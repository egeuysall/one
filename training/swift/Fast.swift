// Generation only, for the base model (the writer and repair models use the same shape). Same math as `Forward`
// in Net.swift, on the CPU with Accelerate. It keeps each layer's keys and values, so a new token costs one
// position instead of the whole text. Training still uses MPSGraph.
import Accelerate
import Foundation

private var HEAD: Int { D / HEADS }

/// out[n,o] = a[n,i] x b[i,o] (+ out when `onto` is 1).
private func product(_ a: UnsafePointer<Float>, _ b: UnsafePointer<Float>, _ out: UnsafeMutablePointer<Float>, _ n: Int, _ i: Int, _ o: Int, transposed: Bool = false, onto: Float = 0) {
    cblas_sgemm(CblasRowMajor, CblasNoTrans, transposed ? CblasTrans : CblasNoTrans, Int32(n), Int32(o), Int32(i), 1, a, Int32(i), b, Int32(transposed ? i : o), onto, out, Int32(o))
}

final class FastModel {
    private var stored: [String: UnsafeMutablePointer<Float>] = [:]
    private let rows: Int, length: Int
    /// Per layer: [rows, length, D].
    private var keys: [UnsafeMutablePointer<Float>] = []
    private var values: [UnsafeMutablePointer<Float>] = []
    private var cosines: [Float] = [], sines: [Float] = []

    init(weights: [String: [Float]], rows: Int, length: Int) {
        self.rows = rows; self.length = length
        for (name, w) in weights where !name.hasPrefix("adam.") {
            let p = UnsafeMutablePointer<Float>.allocate(capacity: w.count)
            w.withUnsafeBufferPointer { p.initialize(from: $0.baseAddress!, count: w.count) }
            stored[name] = p
        }
        for _ in 0..<LAYERS {
            keys.append(.allocate(capacity: rows * length * D))
            values.append(.allocate(capacity: rows * length * D))
        }
        let half = HEAD / 2
        for t in 0..<length { for i in 0..<half { let a = Float(t) / pow(10000, Float(i) / Float(half)); cosines.append(cos(a)); sines.append(sin(a)) } }
    }

    private func weight(_ name: String) -> UnsafeMutablePointer<Float> {
        guard let p = stored[name] else { fatalError("checkpoint lacks \(name)") }
        return p
    }

    private func norm(_ name: String, _ x: [Float], _ n: Int) -> [Float] {
        let w = weight(name)
        var out = [Float](repeating: 0, count: n * D)
        x.withUnsafeBufferPointer { input in
            out.withUnsafeMutableBufferPointer { result in
                for r in 0..<n {
                    var square: Float = 0
                    vDSP_svesq(input.baseAddress! + r * D, 1, &square, vDSP_Length(D))
                    var scale = 1 / (square / Float(D) + 1e-6).squareRoot()
                    vDSP_vsmul(input.baseAddress! + r * D, 1, &scale, result.baseAddress! + r * D, 1, vDSP_Length(D))
                    vDSP_vmul(result.baseAddress! + r * D, 1, w, 1, result.baseAddress! + r * D, 1, vDSP_Length(D))
                }
            }
        }
        return out
    }

    private func linear(_ name: String, _ x: [Float], _ n: Int, _ i: Int, _ o: Int) -> [Float] {
        var out = [Float](repeating: 0, count: n * o)
        product(x, weight(name), &out, n, i, o)
        return out
    }

    private func rotate(_ x: UnsafeMutablePointer<Float>, _ position: Int) {
        let half = HEAD / 2
        for h in 0..<HEADS {
            let base = x + h * HEAD
            for i in 0..<half {
                let a = base[i], b = base[half + i], c = cosines[position * half + i], s = sines[position * half + i]
                base[i] = a * c - b * s
                base[half + i] = a * s + b * c
            }
        }
    }

    /// Item r is the token at `positions[r]` of row `rowOf[r]`. It sees that row up to its own position.
    private func attention(_ layer: Int, _ x: [Float], _ rowOf: [Int], _ positions: [Int]) -> [Float] {
        let n = positions.count, p = "l\(layer).att"
        var q = linear(p + ".q", x, n, D, D), k = linear(p + ".k", x, n, D, D)
        let v = linear(p + ".v", x, n, D, D)
        let cachedKeys = keys[layer], cachedValues = values[layer]
        q.withUnsafeMutableBufferPointer { queries in
            k.withUnsafeMutableBufferPointer { fresh in
                v.withUnsafeBufferPointer { freshValues in
                    for r in 0..<n {
                        rotate(queries.baseAddress! + r * D, positions[r])
                        rotate(fresh.baseAddress! + r * D, positions[r])
                        let at = (rowOf[r] * length + positions[r]) * D
                        (cachedKeys + at).update(from: fresh.baseAddress! + r * D, count: D)
                        (cachedValues + at).update(from: freshValues.baseAddress! + r * D, count: D)
                    }
                }
            }
        }
        var out = [Float](repeating: 0, count: n * D)
        out.withUnsafeMutableBufferPointer { result in
            q.withUnsafeBufferPointer { queries in
                let target = result.baseAddress!, source = queries.baseAddress!
                DispatchQueue.concurrentPerform(iterations: n) { r in
                    let seen = positions[r] + 1, start = rowOf[r] * length * D
                    var scores = [Float](repeating: 0, count: seen)
                    for h in 0..<HEADS {
                        cblas_sgemv(CblasRowMajor, CblasNoTrans, Int32(seen), Int32(HEAD), 1 / Float(HEAD).squareRoot(), cachedKeys + start + h * HEAD, Int32(D), source + r * D + h * HEAD, 1, 0, &scores, 1)
                        var peak: Float = 0
                        vDSP_maxv(scores, 1, &peak, vDSP_Length(seen))
                        var shift = -peak
                        vDSP_vsadd(scores, 1, &shift, &scores, 1, vDSP_Length(seen))
                        var count = Int32(seen)
                        vvexpf(&scores, scores, &count)
                        var total: Float = 0
                        vDSP_sve(scores, 1, &total, vDSP_Length(seen))
                        cblas_sgemv(CblasRowMajor, CblasTrans, Int32(seen), Int32(HEAD), 1 / total, cachedValues + start + h * HEAD, Int32(D), scores, 1, 0, target + r * D + h * HEAD, 1)
                    }
                }
            }
        }
        return linear(p + ".o", out, n, D, D)
    }

    private func feedForward(_ p: String, _ x: [Float]) -> [Float] {
        let n = x.count / D
        let up = linear(p + ".up", x, n, D, FF)
        var gate = linear(p + ".gate", x, n, D, FF)
        for i in 0..<gate.count { gate[i] = gate[i] / (1 + expf(-gate[i])) * up[i] }
        return linear(p + ".down", gate, n, FF, D)
    }

    /// Adds these tokens to their rows and returns the final hidden state of each, [items, D].
    func forward(_ ids: [Int], _ rowOf: [Int], _ positions: [Int]) -> [Float] {
        let n = ids.count, embed = weight("embed")
        var h = [Float](repeating: 0, count: n * D)
        h.withUnsafeMutableBufferPointer { out in
            for r in 0..<n { (out.baseAddress! + r * D).update(from: embed + ids[r] * D, count: D) }
        }
        for l in 0..<LAYERS {
            let a = attention(l, norm("l\(l).n1", h, n), rowOf, positions)
            vDSP_vadd(h, 1, a, 1, &h, 1, vDSP_Length(h.count))
            let f = feedForward("l\(l).ff", norm("l\(l).n2", h, n))
            vDSP_vadd(h, 1, f, 1, &h, 1, vDSP_Length(h.count))
        }
        return h
    }

    /// Scores over the vocabulary for hidden states [items, D].
    func logits(_ hidden: [Float]) -> [Float] {
        let n = hidden.count / D
        var out = [Float](repeating: 0, count: n * V)
        product(norm("final.norm", hidden, n), weight("embed"), &out, n, D, V, transposed: true)
        return out
    }

    /// Copies the first `count` positions of one row into another, so a shared prompt is processed once.
    func copy(row from: Int, to: Int, count: Int) {
        for l in 0..<LAYERS {
            (keys[l] + to * length * D).update(from: keys[l] + from * length * D, count: count * D)
            (values[l] + to * length * D).update(from: values[l] + from * length * D, count: count * D)
        }
    }
}

/// Greedy for the first row and at temperature 0, else a draw from the 40 likeliest. Each row draws from its own
/// random numbers, so stopping one row early does not change what the others write.
/// `braces[id]` is the number of "{" minus "}" in that token's text. When it is not empty, a row stops as soon as its
/// braces are balanced again, counting from the "{" that ended the prompt. That is where the function ends.
func fastGenerate(weights: [String: [Float]], prompts: [[Int]], maxNew: Int, temperature: Float, seed: UInt64, braces: [Int] = []) -> [[Int]] {
    let B = min(20, prompts.count), K = 40
    let seqsAll = prompts.map { Array($0.suffix(512 - maxNew)) }
    let length = (seqsAll.map { $0.count }.max() ?? 1) + maxNew
    let model = FastModel(weights: weights, rows: B, length: length)
    var outputs: [[Int]] = []
    var at = 0
    while at < prompts.count {
        let rows = min(B, prompts.count - at)
        let group = Array(seqsAll[at..<(at + rows)])
        var produced = [[Int]](repeating: [], count: rows)
        var finished = [Bool](repeating: false, count: rows)
        var open = [Int](repeating: 1, count: rows)
        var samplers = (0..<rows).map { RNG(seed &* 0x100000001B3 &+ UInt64(at + $0) &+ 1) }
        var last = [Float](repeating: 0, count: rows * V)
        // Read the prompts. Rows with the same prompt share the work.
        var done: [[Int]: Int] = [:]
        for i in 0..<rows {
            let prompt = group[i]
            if let j = done[prompt] {
                model.copy(row: j, to: i, count: prompt.count)
                for v in 0..<V { last[i * V + v] = last[j * V + v] }
                continue
            }
            let hidden = model.forward(prompt, [Int](repeating: i, count: prompt.count), Array(0..<prompt.count))
            let scores = model.logits(Array(hidden.suffix(D)))
            for v in 0..<V { last[i * V + v] = scores[v] }
            done[prompt] = i
        }
        for step in 0..<maxNew {
            for i in 0..<rows where !finished[i] {
                let from = i * V
                var nextId = 0
                for v in 1..<V where last[from + v] > last[from + nextId] { nextId = v }
                if temperature > 0 && at + i > 0 {
                    let top = topK(last, from, K)
                    let peak = last[from + top[0]]
                    let chances = top.map { exp((last[from + $0] - peak) / temperature) }
                    var left = samplers[i].unit() * chances.reduce(0, +)
                    var pick = 0
                    while pick < K - 1 && left >= chances[pick] { left -= chances[pick]; pick += 1 }
                    nextId = top[pick]
                }
                if nextId == V - 1 { finished[i] = true } else {
                    produced[i].append(nextId)
                    if !braces.isEmpty { open[i] += braces[nextId]; if open[i] <= 0 { finished[i] = true } }
                }
            }
            let active = (0..<rows).filter { !finished[$0] }
            if active.isEmpty || step == maxNew - 1 { break }
            let scores = model.logits(model.forward(active.map { produced[$0].last! }, active, active.map { group[$0].count + produced[$0].count - 1 }))
            for (n, i) in active.enumerated() { for v in 0..<V { last[i * V + v] = scores[n * V + v] } }
        }
        outputs += produced
        at += rows
    }
    return outputs
}

/// How likely the model finds the last `tail` tokens of each prompt, given what comes before them: the mean log
/// probability per token. Higher means the text fits its context better.
func fastScore(weights: [String: [Float]], prompts: [[Int]], tails: [Int]) -> [Float] {
    let model = FastModel(weights: weights, rows: 1, length: 512)
    return zip(prompts, tails).map { prompt, tail in
        let ids = Array(prompt.suffix(512))
        let count = min(tail, ids.count - 1)
        if count <= 0 { return 0 }
        let hidden = model.forward(ids, [Int](repeating: 0, count: ids.count), Array(0..<ids.count))
        // The state at position p predicts token p + 1.
        let from = ids.count - 1 - count
        let scores = model.logits(Array(hidden[(from * D)..<((from + count) * D)]))
        var total: Float = 0
        for n in 0..<count {
            let row = scores[(n * V)..<((n + 1) * V)]
            let peak = row.max()!
            total += scores[n * V + ids[from + n + 1]] - peak - log(row.reduce(0) { $0 + exp($1 - peak) })
        }
        return total / Float(count)
    }
}

/// Indices of the k largest of V values starting at `from`, largest first.
private func topK(_ values: [Float], _ from: Int, _ k: Int) -> [Int] {
    var best: [Int] = []
    for v in 0..<V {
        let score = values[from + v]
        if best.count == k && score <= values[from + best[k - 1]] { continue }
        var at = best.count
        while at > 0 && values[from + best[at - 1]] < score { at -= 1 }
        best.insert(v, at: at)
        if best.count > k { best.removeLast() }
    }
    return best
}
