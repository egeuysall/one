import Foundation
import Metal
import MetalPerformanceShadersGraph

let args = Array(CommandLine.arguments.dropFirst())
func flag(_ n: String, _ d: String) -> String { if let i = args.firstIndex(of: "--" + n), i + 1 < args.count { return args[i + 1] }; return d }
let device = MTLCreateSystemDefaultDevice()!
let queue = device.makeCommandQueue()!
let graphDevice = MPSGraphDevice(mtlDevice: device)

func feed<T>(_ a: [T], _ shape: [Int], _ type: MPSDataType) -> MPSGraphTensorData {
    MPSGraphTensorData(device: graphDevice, data: data(a), shape: ns(shape), dataType: type)
}
func floats(_ t: MPSGraphTensorData) -> [Float] {
    var out = [Float](repeating: 0, count: t.shape.reduce(1) { $0 * $1.intValue })
    out.withUnsafeMutableBytes { t.mpsndarray().readBytes($0.baseAddress!, strideBytes: nil) }
    return out
}
func readInts(_ t: MPSGraphTensorData) -> [Int32] {
    var out = [Int32](repeating: 0, count: t.shape.reduce(1) { $0 * $1.intValue })
    out.withUnsafeMutableBytes { t.mpsndarray().readBytes($0.baseAddress!, strideBytes: nil) }
    return out
}

// Checkpoint: u32 header length, JSON [[name, count]], then raw float32.
func save(_ path: String, _ entries: [(String, [Float])]) {
    let header = try! JSONSerialization.data(withJSONObject: entries.map { [$0.0, $0.1.count] as [Any] })
    var len = UInt32(header.count)
    var out = Data(bytes: &len, count: 4); out.append(header)
    for e in entries { out.append(data(e.1)) }
    try! out.write(to: URL(fileURLWithPath: path), options: .atomic)
}
func load(_ path: String) -> [String: [Float]] {
    let d = try! Data(contentsOf: URL(fileURLWithPath: path))
    let len = Int(d.prefix(4).withUnsafeBytes { $0.loadUnaligned(as: UInt32.self) })
    let header = try! JSONSerialization.jsonObject(with: d.subdata(in: 4..<(4 + len))) as! [[Any]]
    var at = 4 + len, out: [String: [Float]] = [:]
    for e in header {
        let name = e[0] as! String, n = e[1] as! Int
        var a = [Float](repeating: 0, count: n)
        if e.count == 4 {
            // 8-bit (training/quantize.ts): one float32 scale per row or column, then n int8 values.
            let channels = e[2] as! Int, byRow = (e[3] as! String) == "row", per = n / channels
            var scales = [Float](repeating: 0, count: channels)
            scales.withUnsafeMutableBytes { _ = d.copyBytes(to: $0, from: at..<(at + channels * 4)) }
            at += channels * 4
            d.withUnsafeBytes { raw in
                let ints = raw.baseAddress!.advanced(by: at).assumingMemoryBound(to: Int8.self)
                for i in 0..<n { a[i] = Float(ints[i]) * scales[byRow ? i / per : i % channels] }
            }
            at += n
        } else {
            a.withUnsafeMutableBytes { _ = d.copyBytes(to: $0, from: at..<(at + n * 4)) }
            at += n * 4
        }
        out[name] = a
    }
    setSize(of: out)
    return out
}

struct Tokens {
    let d: Data
    let count: Int
    init(_ path: String) { d = try! Data(contentsOf: URL(fileURLWithPath: path), options: .alwaysMapped); count = d.count / 2 }
    func window(_ at: Int, _ n: Int) -> [Int32] { d.withUnsafeBytes { raw in let p = raw.bindMemory(to: UInt16.self); return (at..<(at + n)).map { Int32(p[$0]) } } }
}

/// One batch of windows of CTX+TGT+1 tokens.
struct Batch {
    var windows: [[Int32]]
    init(_ t: Tokens, _ B: Int, _ rng: inout RNG) { windows = (0..<B).map { _ in t.window(Int.random(in: 0..<(t.count - CTX - TGT - 1), using: &rng), CTX + TGT + 1) } }
}

enum Context { case full, none, shuffled }

/// Builds inputs, labels and a loss weight for one batch. Evaluation weighs only the 256 target tokens.
func inputs(_ kind: Kind, _ b: Batch, _ T: Int, _ mode: Context, targetOnly: Bool) -> (tokens: [Int32], context: [Int32], labels: [Int32], weight: [Float]) {
    var tok = [Int32](), ctx = [Int32](), lab = [Int32](), w = [Float]()
    let B = b.windows.count
    for i in 0..<B {
        let own = b.windows[i]
        let other = b.windows[(i + 1) % B]
        let source = mode == .shuffled ? other : own
        let start = CTX + TGT - T
        for p in start..<(CTX + TGT) {
            tok.append(p < CTX ? source[p] : own[p])
            lab.append(own[p + 1])
            w.append(!targetOnly || p >= CTX ? 1 : 0)
        }
        if kind == .compiled { ctx.append(contentsOf: source[0..<CTX]) }
    }
    return (tok, ctx, lab, w)
}

final class Runner {
    let f: Forward
    let kind: Kind, B: Int, T: Int
    let labels: MPSGraphTensor, weight: MPSGraphTensor, lr: MPSGraphTensor, step: MPSGraphTensor
    let loss: MPSGraphTensor
    var gradNorm: MPSGraphTensor? = nil
    var ops: [MPSGraphOperation] = []
    var lossOnTargetOnly = false
    var moments: [(String, MPSGraphTensor)] = []

    init(_ kind: Kind, B: Int, T: Int, weights: [String: [Float]], train: Bool, aux: Double = 0) {
        self.kind = kind; self.B = B; self.T = T
        let model = weights.filter { !$0.key.hasPrefix("adam.") }
        f = Forward(kind, B: B, T: T, weights: model)
        let n = f.net, g = n.g
        labels = g.placeholder(shape: ns([B, T]), dataType: .int32, name: "labels")
        weight = g.placeholder(shape: ns([B, T]), dataType: .float32, name: "weight")
        lr = g.placeholder(shape: [1], dataType: .float32, name: "lr")
        step = g.placeholder(shape: [1], dataType: .float32, name: "step")
        let ce = g.softMaxCrossEntropy(f.logits, labels: n.oneHot(labels), axis: 2, reuctionType: .none, name: nil)
        let w = n.view(weight, [B * T])
        let total = g.reductionSum(with: n.mul(n.view(ce, [B * T]), w), axis: 0, name: nil)
        loss = n.view(n.div(total, g.reductionSum(with: w, axis: 0, name: nil)), [1])
        guard train else { return }
        // M6b fix: each node's latents must also predict which tokens the node holds. Training only; `loss` stays pure.
        var objective = loss
        if aux > 0 {
            let NB = B * NODES, width = LATENTS * D
            let z = n.view(n.norm("aux.norm", f.latents!), [NB, width])
            let logits = n.add(n.mm(z, n.param("aux.head", [width, V], 0.02)), n.param("aux.bias", [1, V], 0, fill: 0))
            let want = n.div(n.view(g.reductionSum(with: n.oneHot(f.context!), axis: 1, name: nil), [NB, V]), n.c(Double(NODE_LEN)))
            let bag = g.softMaxCrossEntropy(logits, labels: want, axis: 1, reuctionType: .none, name: nil)
            objective = n.add(loss, n.mul(n.view(g.mean(of: n.view(bag, [NB]), axes: [0], name: nil), [1]), n.c(aux)))
        }
        let grads = g.gradients(of: objective, with: n.vars, name: nil)
        var sq = n.c(0)
        for v in n.vars { let x = grads[v]!; sq = n.add(sq, g.reductionSum(with: n.view(n.mul(x, x), [-1]), axis: 0, name: nil)) }
        let gn = g.squareRoot(with: sq, name: nil)
        gradNorm = n.view(gn, [1])
        // Clip the global gradient norm to 1, then AdamW.
        let clip = g.minimum(n.c(1), n.div(n.c(1), n.add(n.view(gn, [1]), n.c(1e-6))), name: nil)
        let b1 = 0.9, b2 = 0.95
        let c1 = n.sub(n.c(1), g.power(n.c(b1), step, name: nil))
        let c2 = n.sub(n.c(1), g.power(n.c(b2), step, name: nil))
        for (i, v) in n.vars.enumerated() {
            let shape = n.shapes[i], name = n.names[i]
            func slot(_ s: String) -> MPSGraphTensor {
                let start = weights["adam.\(s).\(name)"] ?? [Float](repeating: 0, count: shape.reduce(1, *))
                let t = g.variable(with: data(start), shape: ns(shape), dataType: .float32, name: "adam.\(s).\(name)")
                moments.append(("adam.\(s).\(name)", t)); return t
            }
            let m = slot("m"), s = slot("v")
            let ones = [Int](repeating: 1, count: shape.count)
            let gr = n.mul(grads[v]!, n.view(clip, ones))
            let m2 = n.add(n.mul(m, n.c(b1)), n.mul(gr, n.c(1 - b1)))
            let s2 = n.add(n.mul(s, n.c(b2)), n.mul(n.mul(gr, gr), n.c(1 - b2)))
            var update = n.div(n.div(m2, n.view(c1, ones)), n.add(g.squareRoot(with: n.div(s2, n.view(c2, ones)), name: nil), n.c(1e-8)))
            if shape.count == 2 && name != "embed" { update = n.add(update, n.mul(v, n.c(0.1))) }
            ops.append(g.assign(v, tensor: n.sub(v, n.mul(update, n.view(lr, ones))), name: nil))
            ops.append(g.assign(m, tensor: m2, name: nil))
            ops.append(g.assign(s, tensor: s2, name: nil))
        }
    }

    private func feeds(_ b: Batch, _ mode: Context, targetOnly: Bool, firstOnly: Bool = false) -> [MPSGraphTensor: MPSGraphTensorData] {
        var x = inputs(kind, b, T, mode, targetOnly: targetOnly)
        if firstOnly { for i in 0..<(B * T) { x.weight[i] = i % T == T - TGT ? 1 : 0 } }
        var d: [MPSGraphTensor: MPSGraphTensorData] = [f.tokens: feed(x.tokens, [B, T], .int32), labels: feed(x.labels, [B, T], .int32), weight: feed(x.weight, [B, T], .float32)]
        if let c = f.context { d[c] = feed(x.context, [B * NODES, NODE_LEN], .int32) }
        return d
    }
    /// Fine-tuning rows with their own labels and loss weights.
    func trainRows(_ tok: [Int32], _ lab: [Int32], _ w: [Float], lr rate: Float, step s: Int) -> Float {
        let d: [MPSGraphTensor: MPSGraphTensorData] = [f.tokens: feed(tok, [B, T], .int32), labels: feed(lab, [B, T], .int32), weight: feed(w, [B, T], .float32), lr: feed([rate], [1], .float32), step: feed([Float(s)], [1], .float32)]
        return floats(f.net.g.run(with: queue, feeds: d, targetTensors: [loss], targetOperations: ops)[loss]!)[0]
    }
    func trainStep(_ b: Batch, lr rate: Float, step s: Int, firstOnly: Bool = false) -> (loss: Float, gradNorm: Float) {
        var d = feeds(b, .full, targetOnly: kind == .compiled || lossOnTargetOnly, firstOnly: firstOnly)
        d[lr] = feed([rate], [1], .float32); d[step] = feed([Float(s)], [1], .float32)
        let r = f.net.g.run(with: queue, feeds: d, targetTensors: [loss, gradNorm!], targetOperations: ops)
        return (floats(r[loss]!)[0], floats(r[gradNorm!]!)[0])
    }
    func evalLoss(_ b: Batch, _ mode: Context, firstOnly: Bool = false) -> Float {
        floats(f.net.g.run(with: queue, feeds: feeds(b, mode, targetOnly: true, firstOnly: firstOnly), targetTensors: [loss], targetOperations: nil)[loss]!)[0]
    }
    func snapshot(optimizer: Bool) -> [(String, [Float])] {
        let g = f.net.g
        var list = Array(zip(f.net.names, f.net.vars))
        if optimizer { list += moments }
        let reads = list.map { g.read($0.1, name: nil) }
        var d: [MPSGraphTensor: MPSGraphTensorData] = [:]
        // A variable read does not depend on any placeholder.
        let r = g.run(with: queue, feeds: d, targetTensors: reads, targetOperations: nil)
        d = [:]
        return zip(list, reads).map { ($0.0.0, floats(r[$0.1]!)) }
    }
}

let command = args.first ?? "help"
guard let size = SIZES[flag("size", "10m")] else { print("sizes: \(SIZES.keys.sorted().joined(separator: " "))"); exit(1) }
setSize(size.d, size.ff, size.layers)
let kind = Kind(rawValue: flag("model", "base"))!
let dataDir = flag("data", ".work/data")
let defaultBatch = 12

switch command {
case "selftest":
    // Overfit a fixed batch: if gradients or the optimizer are wrong, the loss does not collapse.
    let tokens = Tokens(dataDir + "/train.bin")
    var rng = RNG(7)
    let batch = Batch(tokens, 2, &rng)
    for k in [Kind.base, .compiled] {
        autoreleasepool {
            let T = k == .base ? CTX + TGT : TGT
            let run = Runner(k, B: 2, T: T, weights: [:], train: true)
            let params = run.f.net.shapes.reduce(0) { $0 + $1.reduce(1, *) }
            let before = run.evalLoss(batch, .full)
            var last = before
            for s in 1...150 { autoreleasepool { last = run.trainStep(batch, lr: 1e-3, step: s).loss } }
            let full = run.evalLoss(batch, .full), shuffled = run.evalLoss(batch, .shuffled)
            print("\(k.rawValue): params \(params), loss \(before) -> \(full) (train \(last)), with swapped context \(shuffled)")
            let snap = Dictionary(uniqueKeysWithValues: run.snapshot(optimizer: false))
            let again = Runner(k, B: 2, T: T, weights: snap, train: false).evalLoss(batch, .full)
            print("  reload from weights: \(again) (should equal \(full))")
            // Context use: each example's context repeats its own token. The decoder input is identical for all
            // examples and only the first target position is scored, so only the context can give the answer.
            var keyed = batch
            for i in 0..<2 { keyed.windows[i] = [Int32](repeating: Int32(1000 + i), count: CTX) + [Int32](repeating: 5, count: 1) + [Int32](repeating: Int32(1000 + i), count: TGT) }
            let probeRun = Runner(k, B: 2, T: T, weights: [:], train: true)
            for s in 1...120 { autoreleasepool { _ = probeRun.trainStep(keyed, lr: 1e-3, step: s, firstOnly: true) } }
            print("  context-only task: loss \(probeRun.evalLoss(keyed, .full, firstOnly: true)), swapped \(probeRun.evalLoss(keyed, .shuffled, firstOnly: true))")
            // Causality: changing the last input token must not change any earlier logit.
            let probe = Runner(k, B: 2, T: T, weights: snap, train: false)
            var x = inputs(k, batch, T, .full, targetOnly: true)
            func logits(_ t: [Int32]) -> [Float] {
                var d = [probe.f.tokens: feed(t, [2, T], .int32)]
                if let c = probe.f.context { d[c] = feed(x.context, [2 * NODES, NODE_LEN], .int32) }
                return floats(probe.f.net.g.run(with: queue, feeds: d, targetTensors: [probe.f.logits], targetOperations: nil)[probe.f.logits]!)
            }
            let a = logits(x.tokens)
            x.tokens[T - 1] = (x.tokens[T - 1] + 1) % Int32(V - 1)
            let b2 = logits(x.tokens)
            var early: Float = 0, lastDiff: Float = 0
            for i in 0..<((T - 1) * V) { early = max(early, abs(a[i] - b2[i])) }
            for i in ((T - 1) * V)..<(T * V) { lastDiff = max(lastDiff, abs(a[i] - b2[i])) }
            print("  causality: earlier logits max diff \(early), changed position max diff \(lastDiff)")
        }
    }

case "bench", "train":
    let tokens = Tokens(dataDir + "/train.bin")
    let B = Int(flag("batch", "\(defaultBatch)"))!
    let T = kind == .base ? Int(flag("seq", "\(CTX + TGT)"))! : TGT
    let total = Int(flag("steps", "30"))!
    let out = flag("out", ".work/ckpt/\(kind.rawValue)")
    try! FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)
    let ck = out + "/state.bin"
    var weights: [String: [Float]] = [:], start = 0
    if command == "train", FileManager.default.fileExists(atPath: ck) {
        weights = load(ck); start = Int(weights["adam.step"]![0]); weights["adam.step"] = nil
        print("resuming at step \(start)")
    }
    let run = Runner(kind, B: B, T: T, weights: weights, train: true, aux: Double(flag("aux", "0"))!)
    run.lossOnTargetOnly = args.contains("--target-only")
    weights = [:]
    let peak: Float = Float(flag("lr", "8e-4"))!, warm = min(400, total / 10 + 1)
    var t0 = Date(), sum: Float = 0, n = 0
    for s in (start + 1)...max(total, start + 1) where s <= total {
        autoreleasepool {
            // The batch depends only on the step, so a resumed run sees the same data, and so do both models.
            var rng = RNG(UInt64(s) &* 1_000_003)
            let batch = Batch(tokens, B, &rng)
            let progress = Float(max(0, s - warm)) / Float(max(1, total - warm))
            let rate = s < warm ? peak * Float(s) / Float(warm) : peak * (0.1 + 0.45 * (1 + cos(.pi * progress)))
            let r = run.trainStep(batch, lr: rate, step: s)
            if !r.loss.isFinite { print("loss is not finite at step \(s)"); exit(1) }
            if command == "bench" && s == 5 { t0 = Date(); n = 0; sum = 0 }
            sum += r.loss; n += 1
            if s % (command == "bench" ? 5 : 100) == 0 {
                let secs = Date().timeIntervalSince(t0)
                print("step \(s) loss \(sum / Float(n)) gradNorm \(r.gradNorm) lr \(rate) s/step \(secs / Double(n))")
                fflush(stdout)
                t0 = Date(); sum = 0; n = 0
            }
            if command == "train" && (s % 1000 == 0 || s == total) {
                save(ck, run.snapshot(optimizer: true) + [("adam.step", [Float(s)])])
                save(out + "/weights.bin", run.snapshot(optimizer: false))
            }
        }
    }

case "finetune":
    // Rows: T+1 little-endian uint16 tokens, then T bytes of loss weight. Starts from given weights, fresh optimizer.
    let T = 512, B = Int(flag("batch", "24"))!, total = Int(flag("steps", "4000"))!
    let raw = try! Data(contentsOf: URL(fileURLWithPath: flag("rows", "")))
    let size = (T + 1) * 2 + T
    precondition(raw.count % size == 0 && raw.count >= size, "bad rows file")
    let rows = raw.count / size
    let out = flag("out", "")
    try! FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)
    let run = Runner(.base, B: B, T: T, weights: load(flag("init", "")), train: true)
    let peak = Float(flag("lr", "2e-4"))!, warm = 100
    var sum: Float = 0
    for s in 1...total {
        autoreleasepool {
            var rng = RNG(UInt64(s) &* 7_919)
            var tok = [Int32](), lab = [Int32](), w = [Float]()
            for _ in 0..<B {
                let at = Int.random(in: 0..<rows, using: &rng) * size
                let ids: [Int32] = (0...T).map { Int32(raw[at + 2 * $0]) | Int32(raw[at + 2 * $0 + 1]) << 8 }
                tok += ids[0..<T]; lab += ids[1...T]
                w += (0..<T).map { Float(raw[at + (T + 1) * 2 + $0]) }
            }
            let progress = Float(max(0, s - warm)) / Float(max(1, total - warm))
            let rate = s < warm ? peak * Float(s) / Float(warm) : peak * (0.1 + 0.45 * (1 + cos(.pi * progress)))
            let l = run.trainRows(tok, lab, w, lr: rate, step: s)
            if !l.isFinite { print("loss is not finite at step \(s)"); exit(1) }
            sum += l
            if s % 200 == 0 { print("step \(s) loss \(sum / 200)"); fflush(stdout); sum = 0 }
        }
    }
    save(out + "/weights.bin", run.snapshot(optimizer: false))

case "eval":
    // Same validation windows for every model and context mode.
    let tokens = Tokens(dataDir + "/val.bin")
    let weights = load(flag("weights", ""))
    let B = 8, batches = Int(flag("batches", "64"))!
    var results: [String: Any] = ["model": kind.rawValue, "windows": B * batches]
    let modes: [(String, Context, Int)] = kind == .base ? [("fullContext", .full, CTX + TGT), ("noContext", .full, TGT), ("swappedContext", .shuffled, CTX + TGT)] : [("fullContext", .full, TGT), ("swappedLatents", .shuffled, TGT)]
    for (name, mode, T) in modes {
        autoreleasepool {
            let run = Runner(kind, B: B, T: T, weights: weights, train: false)
            var rng = RNG(99), per: [Double] = [], secs = 0.0
            for i in 0..<batches {
                autoreleasepool {
                    let batch = Batch(tokens, B, &rng)
                    let t = Date()
                    per.append(Double(run.evalLoss(batch, mode)) / log(2.0))
                    if i > 0 { secs += Date().timeIntervalSince(t) }
                }
            }
            results[name] = ["bitsPerToken": per.reduce(0, +) / Double(per.count), "perBatch": per, "msPerBatch": secs / Double(max(1, batches - 1)) * 1000]
            print("\(kind.rawValue) \(name): \(per.reduce(0, +) / Double(per.count)) bits/token")
        }
    }
    let out = try! JSONSerialization.data(withJSONObject: results, options: [.sortedKeys])
    try! out.write(to: URL(fileURLWithPath: flag("out", "eval.json")))

case "probe":
    // M6b B2: a linear layer from one node's latents to the distribution of tokens in that node. Encoder frozen.
    let train = Tokens(dataDir + "/train.bin"), valid = Tokens(dataDir + "/val.bin")
    let trained = load(flag("weights", ""))
    let B = 12, steps = Int(flag("steps", "1500"))!
    var results: [String: Any] = ["steps": steps]
    for mode in ["trained", "bias", "random"] {
        autoreleasepool {
            let f = Forward(.compiled, B: B, T: TGT, weights: mode == "random" ? [:] : trained)
            let n = f.net, g = n.g, NB = B * NODES, width = LATENTS * D
            var x = n.view(f.latents!, [NB, width])
            func contextFeed(_ b: Batch) -> MPSGraphTensorData { feed(b.windows.flatMap { Array($0[0..<CTX]) }, [NB, NODE_LEN], .int32) }
            // Standardize each feature with statistics from training nodes, so every encoder gets the same scale.
            var sums = [Double](repeating: 0, count: width), squares = sums
            for c in 0..<16 {
                autoreleasepool {
                    var rng = RNG(UInt64(900_000 + c))
                    let values = floats(g.run(with: queue, feeds: [f.context!: contextFeed(Batch(train, B, &rng))], targetTensors: [x], targetOperations: nil)[x]!)
                    for (i, v) in values.enumerated() { sums[i % width] += Double(v); squares[i % width] += Double(v) * Double(v) }
                }
            }
            let seen = Double(16 * NB)
            let mean = sums.map { $0 / seen }
            let variance = zip(squares, mean).map { max(0, $0 / seen - $1 * $1) }
            let between = variance.reduce(0, +), total2 = squares.reduce(0, +) / seen
            results[mode + "BetweenNodeShare"] = between / max(total2, 1e-12)
            x = n.mul(n.sub(x, g.constant(data(mean.map { Float($0) }), shape: ns([1, width]), dataType: .float32)),
                      g.constant(data(variance.map { Float(1 / ($0 + 1e-8).squareRoot()) }), shape: ns([1, width]), dataType: .float32))
            if mode == "bias" { x = n.mul(x, n.c(0)) }
            let w = g.variable(with: data([Float](repeating: 0, count: width * V)), shape: ns([width, V]), dataType: .float32, name: "probe.w")
            var freq = [Float](repeating: 1, count: V)
            do { var rng = RNG(77); for _ in 0..<200 { for t in train.window(Int.random(in: 0..<(train.count - 4096), using: &rng), 4096) { freq[Int(t)] += 1 } } }
            let all = freq.reduce(0, +)
            let bias = g.variable(with: data(freq.map { log($0 / all) }), shape: ns([1, V]), dataType: .float32, name: "probe.b")
            let want = n.div(n.view(g.reductionSum(with: n.oneHot(f.context!), axis: 1, name: nil), [NB, V]), n.c(Double(NODE_LEN)))
            let ce = g.softMaxCrossEntropy(n.add(n.mm(x, w), bias), labels: want, axis: 1, reuctionType: .none, name: nil)
            let loss = n.view(g.mean(of: n.view(ce, [NB]), axes: [0], name: nil), [1])
            let grads = g.gradients(of: loss, with: [w, bias], name: nil)
            let rate = g.placeholder(shape: [1], dataType: .float32, name: "rate"), count = g.placeholder(shape: [1], dataType: .float32, name: "count")
            var ops: [MPSGraphOperation] = []
            for (i, v) in [w, bias].enumerated() {
                let shape = i == 0 ? [width, V] : [1, V]
                let zero = data([Float](repeating: 0, count: shape.reduce(1, *)))
                let m = g.variable(with: zero, shape: ns(shape), dataType: .float32, name: "pm\(i)")
                let s = g.variable(with: zero, shape: ns(shape), dataType: .float32, name: "ps\(i)")
                let gr = grads[v]!
                let m2 = n.add(n.mul(m, n.c(0.9)), n.mul(gr, n.c(0.1)))
                let s2 = n.add(n.mul(s, n.c(0.99)), n.mul(n.mul(gr, gr), n.c(0.01)))
                let c1 = n.sub(n.c(1), g.power(n.c(0.9), count, name: nil)), c2 = n.sub(n.c(1), g.power(n.c(0.99), count, name: nil))
                let up = n.div(n.div(m2, n.view(c1, [1, 1])), n.add(g.squareRoot(with: n.div(s2, n.view(c2, [1, 1])), name: nil), n.c(1e-8)))
                ops.append(g.assign(v, tensor: n.sub(v, n.mul(up, n.view(rate, [1, 1]))), name: nil))
                ops.append(g.assign(m, tensor: m2, name: nil)); ops.append(g.assign(s, tensor: s2, name: nil))
            }
            var sum: Float = 0
            for s in 1...steps {
                autoreleasepool {
                    var rng = RNG(UInt64(s) &* 1_000_003)
                    // The bias needs large steps to reach token frequencies; the weights see 1,024 inputs, so they get small ones.
                    let lr: Float = 1e-3 * (0.05 + 0.475 * (1 + cos(.pi * Float(s) / Float(steps))))
                    let r = g.run(with: queue, feeds: [f.context!: contextFeed(Batch(train, B, &rng)), rate: feed([lr], [1], .float32), count: feed([Float(s)], [1], .float32)], targetTensors: [loss], targetOperations: ops)
                    sum += floats(r[loss]!)[0]
                    if s % 300 == 0 { print("probe \(mode) step \(s) loss \(sum / 300)"); fflush(stdout); sum = 0 }
                }
            }
            var rng = RNG(99), total = 0.0
            for _ in 0..<64 {
                autoreleasepool {
                    let r = g.run(with: queue, feeds: [f.context!: contextFeed(Batch(valid, B, &rng))], targetTensors: [loss], targetOperations: nil)
                    total += Double(floats(r[loss]!)[0]) / log(2.0)
                }
            }
            results[mode] = total / 64
            print("probe \(mode): \(total / 64) bits/token on validation")
        }
    }
    try! JSONSerialization.data(withJSONObject: results, options: [.sortedKeys]).write(to: URL(fileURLWithPath: flag("out", "probe.json")))

case "generate":
    // Completion. Input: JSON [[tokenIds]]. Output: JSON of continuations.
    // Greedy unless --temperature is above 0. Then each token is drawn from the 40 likeliest; the first row stays greedy.
    let temperature = Float(flag("temperature", "0"))!
    var sampler = RNG(UInt64(flag("seed", "1"))!)
    let weights = load(flag("weights", ""))
    let prompts = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: flag("prompts", "")))) as! [[Int]]
    let maxNew = Int(flag("max", "200"))!, B = min(20, prompts.count)
    // The fast CPU path is the default. `--engine graph` is the original, kept to check that they agree.
    if flag("engine", "fast") == "fast" {
        let braces = flag("braces", "").isEmpty ? [] : (try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: flag("braces", "")))) as! [Int])
        let out = fastGenerate(weights: weights, prompts: prompts, maxNew: maxNew, temperature: temperature, seed: UInt64(flag("seed", "1"))!, braces: braces)
        try! JSONSerialization.data(withJSONObject: out).write(to: URL(fileURLWithPath: flag("out", "gen.json")))
        break
    }
    // Only as long as needed, in steps of 64. Attention is causal, so unused room after the text changes nothing
    // but costs time. 512 is the most the model supports.
    let longest = min(prompts.map { $0.count }.max() ?? 0, 512 - maxNew)
    let T = min(512, (longest + maxNew + 63) / 64 * 64)
    let f = Forward(.base, B: B, T: T, weights: weights)
    let g = f.net.g
    let K = 40
    let best = g.reductionArgMaximum(with: f.logits, axis: 2, name: nil)
    let top = g.topK(f.logits, axis: 2, k: K, name: nil)
    var outputs: [[Int]] = []
    var at = 0
    while at < prompts.count {
        let group = (0..<B).map { at + $0 < prompts.count ? prompts[at + $0] : [V - 1] }
        var seqs = group.map { Array($0.suffix(T - maxNew)) }
        let lens = seqs.map { $0.count }
        var finished = [Bool](repeating: false, count: B)
        for _ in 0..<maxNew {
            autoreleasepool {
                var flat = [Int32]()
                for s in seqs { flat += s.map { Int32($0) } + [Int32](repeating: 0, count: T - s.count) }
                let sampling = temperature > 0
                let wanted = sampling ? [best, top[0], top[1]] : [best]
                let r = g.run(with: queue, feeds: [f.tokens: feed(flat, [B, T], .int32)], targetTensors: wanted, targetOperations: nil)
                let ids = readInts(r[best]!)
                let values = sampling ? floats(r[top[0]]!) : [], indices = sampling ? readInts(r[top[1]]!) : []
                for i in 0..<B {
                    var nextId = Int(ids[i * T + seqs[i].count - 1])
                    if sampling && at + i > 0 && !finished[i] {
                        let from = (i * T + seqs[i].count - 1) * K
                        let peak = values[from]
                        let weights = (0..<K).map { exp((values[from + $0] - peak) / temperature) }
                        var left = sampler.unit() * weights.reduce(0, +)
                        var pick = 0
                        while pick < K - 1 && left >= weights[pick] { left -= weights[pick]; pick += 1 }
                        nextId = Int(indices[from + pick])
                    }
                    if nextId == V - 1 { finished[i] = true }
                    seqs[i].append(finished[i] ? V - 1 : nextId)
                }
            }
            if finished.allSatisfy({ $0 }) { break }
        }
        for i in 0..<B where at + i < prompts.count { outputs.append(Array(seqs[i].dropFirst(lens[i]).prefix { $0 != V - 1 })) }
        at += B
    }
    try! JSONSerialization.data(withJSONObject: outputs).write(to: URL(fileURLWithPath: flag("out", "gen.json")))

case "score":
    // Input: JSON [{"ids": [tokenIds], "tail": n}]. Output: JSON of mean log probabilities of each tail.
    let items = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: flag("prompts", "")))) as! [[String: Any]]
    let scored = fastScore(weights: load(flag("weights", "")), prompts: items.map { $0["ids"] as! [Int] }, tails: items.map { $0["tail"] as! Int })
    try! JSONSerialization.data(withJSONObject: scored).write(to: URL(fileURLWithPath: flag("out", "score.json")))

default:
    print("commands: selftest | bench | train | finetune | eval | probe | generate | score")
}
