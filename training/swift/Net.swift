// Two models written from scratch on Apple's MPSGraph. No ML framework, no pretrained weights.
import Foundation
import MetalPerformanceShadersGraph

let V = 8192
/// The base model's size. `10m` is the one trained so far; the compiled design only exists at that size.
var D = 256, HEADS = 4, FF = 680, LAYERS = 11
let SIZES: [String: (d: Int, ff: Int, layers: Int)] = ["10m": (256, 680, 11), "30m": (384, 1024, 17), "100m": (640, 1704, 19)]
/// Heads are always 64 wide.
func setSize(_ d: Int, _ ff: Int, _ layers: Int) { D = d; HEADS = d / 64; FF = ff; LAYERS = layers }
/// A weights file says its own size.
func setSize(of weights: [String: [Float]]) {
    guard let embed = weights["embed"], let up = weights["l0.ff.up"] else { return }
    let d = embed.count / V
    setSize(d, up.count / d, weights.keys.filter { $0.hasPrefix("l") && $0.hasSuffix(".n1") && !$0.hasPrefix("latent") }.count)
}
let CTX = 768, TGT = 256, NODES = 8, NODE_LEN = 96, LATENTS = 4, SLOTS = 64

enum Kind: String { case base, compiled }

struct RNG: RandomNumberGenerator {
    var s: UInt64
    init(_ seed: UInt64) { s = seed }
    mutating func next() -> UInt64 { s &+= 0x9E3779B97F4A7C15; var z = s; z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9; z = (z ^ (z >> 27)) &* 0x94D049BB133111EB; return z ^ (z >> 31) }
    mutating func unit() -> Float { Float(next() >> 40) / Float(1 << 24) }
    mutating func normal() -> Float { (-2 * log(max(unit(), 1e-7))).squareRoot() * cos(2 * .pi * unit()) }
}

func data<T>(_ a: [T]) -> Data { a.withUnsafeBufferPointer { Data(buffer: $0) } }
func ns(_ s: [Int]) -> [NSNumber] { s.map { NSNumber(value: $0) } }

final class Net {
    let g = MPSGraph()
    var names: [String] = []
    var vars: [MPSGraphTensor] = []
    var shapes: [[Int]] = []
    private var stored: [String: [Float]]
    private var rng = RNG(1)
    init(weights: [String: [Float]]) { stored = weights }

    func c(_ x: Double) -> MPSGraphTensor { g.constant(x, dataType: .float32) }
    func add(_ a: MPSGraphTensor, _ b: MPSGraphTensor) -> MPSGraphTensor { g.addition(a, b, name: nil) }
    func sub(_ a: MPSGraphTensor, _ b: MPSGraphTensor) -> MPSGraphTensor { g.subtraction(a, b, name: nil) }
    func mul(_ a: MPSGraphTensor, _ b: MPSGraphTensor) -> MPSGraphTensor { g.multiplication(a, b, name: nil) }
    func div(_ a: MPSGraphTensor, _ b: MPSGraphTensor) -> MPSGraphTensor { g.division(a, b, name: nil) }
    func mm(_ a: MPSGraphTensor, _ b: MPSGraphTensor) -> MPSGraphTensor { g.matrixMultiplication(primary: a, secondary: b, name: nil) }
    func view(_ a: MPSGraphTensor, _ s: [Int]) -> MPSGraphTensor { g.reshape(a, shape: ns(s), name: nil) }
    func swap(_ a: MPSGraphTensor, _ i: Int, _ j: Int) -> MPSGraphTensor { g.transposeTensor(a, dimension: i, withDimension: j, name: nil) }

    func param(_ name: String, _ shape: [Int], _ std: Float, fill: Float? = nil) -> MPSGraphTensor {
        precondition(!names.contains(name), "duplicate weight name \(name)")
        let n = shape.reduce(1, *)
        var values: [Float]
        if let s = stored[name] { precondition(s.count == n, "shape mismatch for \(name)"); values = s }
        else {
            precondition(stored.isEmpty, "checkpoint lacks \(name)")
            if let f = fill { values = [Float](repeating: f, count: n) } else { values = (0..<n).map { _ in rng.normal() * std } }
        }
        let v = g.variable(with: data(values), shape: ns(shape), dataType: .float32, name: name)
        names.append(name); vars.append(v); shapes.append(shape)
        return v
    }

    /// x [B,T,i] times a weight [i,o].
    func linear(_ name: String, _ x: MPSGraphTensor, _ i: Int, _ o: Int, std: Float = 0.02) -> MPSGraphTensor {
        mm(x, view(param(name, [i, o], std), [1, i, o]))
    }
    func norm(_ name: String, _ x: MPSGraphTensor) -> MPSGraphTensor {
        let ms = g.mean(of: mul(x, x), axes: [2], name: nil)
        return mul(mul(x, g.reverseSquareRoot(with: add(ms, c(1e-6)), name: nil)), view(param(name, [D], 0, fill: 1), [1, 1, D]))
    }
    private func rope(_ x: MPSGraphTensor, _ T: Int) -> MPSGraphTensor {
        let k = D / HEADS, half = k / 2
        var cs = [Float](), sn = [Float]()
        for t in 0..<T { for i in 0..<half { let a = Float(t) / pow(10000, Float(i) / Float(half)); cs.append(cos(a)); sn.append(sin(a)) } }
        let cosT = g.constant(data(cs), shape: ns([1, 1, T, half]), dataType: .float32)
        let sinT = g.constant(data(sn), shape: ns([1, 1, T, half]), dataType: .float32)
        let a = g.sliceTensor(x, dimension: 3, start: 0, length: half, name: nil)
        let b = g.sliceTensor(x, dimension: 3, start: half, length: half, name: nil)
        return g.concatTensors([sub(mul(a, cosT), mul(b, sinT)), add(mul(a, sinT), mul(b, cosT))], dimension: 3, name: nil)
    }
    /// Multi-head attention. x [B,Tq,D] attends to y [B,Tk,D]. Causal and rotary apply to self-attention only.
    func attention(_ p: String, _ x: MPSGraphTensor, _ y: MPSGraphTensor, B: Int, Tq: Int, Tk: Int, causal: Bool, rotary: Bool, layers: Int) -> MPSGraphTensor {
        let k = D / HEADS
        func split(_ t: MPSGraphTensor, _ T: Int) -> MPSGraphTensor { swap(view(t, [B, T, HEADS, k]), 1, 2) }
        var q = split(linear(p + ".q", x, D, D), Tq)
        var key = split(linear(p + ".k", y, D, D), Tk)
        let v = split(linear(p + ".v", y, D, D), Tk)
        if rotary { q = rope(q, Tq); key = rope(key, Tk) }
        var scores = mul(mm(q, swap(key, 2, 3)), c(1 / Double(k).squareRoot()))
        if causal {
            var m = [Float](repeating: 0, count: Tq * Tk)
            for i in 0..<Tq { for j in 0..<Tk where j > i { m[i * Tk + j] = -1e9 } }
            scores = add(scores, g.constant(data(m), shape: ns([1, 1, Tq, Tk]), dataType: .float32))
        }
        let out = mm(g.softMax(with: scores, axis: 3, name: nil), v)
        return linear(p + ".o", view(swap(out, 1, 2), [B, Tq, D]), D, D, std: 0.02 / Float(2 * layers).squareRoot())
    }
    func ffn(_ p: String, _ x: MPSGraphTensor, layers: Int) -> MPSGraphTensor {
        let a = linear(p + ".up", x, D, FF), gate = linear(p + ".gate", x, D, FF)
        let silu = mul(gate, g.sigmoid(with: gate, name: nil))
        return linear(p + ".down", mul(silu, a), FF, D, std: 0.02 / Float(2 * layers).squareRoot())
    }
    func selfBlock(_ p: String, _ x0: MPSGraphTensor, B: Int, T: Int, causal: Bool, rotary: Bool, layers: Int) -> MPSGraphTensor {
        let h = norm(p + ".n1", x0)
        let x = add(x0, attention(p + ".att", h, h, B: B, Tq: T, Tk: T, causal: causal, rotary: rotary, layers: layers))
        return add(x, ffn(p + ".ff", norm(p + ".n2", x), layers: layers))
    }
    func crossBlock(_ p: String, _ x: MPSGraphTensor, _ memory: MPSGraphTensor, B: Int, Tq: Int, Tk: Int, layers: Int) -> MPSGraphTensor {
        add(x, attention(p + ".cross", norm(p + ".n0", x), memory, B: B, Tq: Tq, Tk: Tk, causal: false, rotary: false, layers: layers))
    }
    /// A [rows,D] weight copied for each batch item. Multiplying by ones is used because MPSGraph found no gradient through broadcast.
    func repeated(_ w: MPSGraphTensor, times: Int, rows: Int) -> MPSGraphTensor {
        let ones = g.constant(1, shape: ns([times, rows, 1]), dataType: .float32)
        return mul(view(w, [1, rows, D]), ones)
    }
    func oneHot(_ ids: MPSGraphTensor) -> MPSGraphTensor {
        g.oneHot(withIndicesTensor: ids, depth: V, axis: 2, dataType: .float32, onValue: 1, offValue: 0, name: nil)
    }
}

/// Forward pass. base: tokens [B,T]. compiled: tokens [B,TGT] and context [B*NODES, NODE_LEN].
struct Forward {
    let net: Net
    let tokens: MPSGraphTensor
    let context: MPSGraphTensor?
    let logits: MPSGraphTensor
    /// compiled only: [B*NODES, LATENTS, D], one set per node, before the node position is added.
    var latents: MPSGraphTensor? = nil
    init(_ kind: Kind, B: Int, T: Int, weights: [String: [Float]]) {
        let n = Net(weights: weights)
        let g = n.g
        let embed = n.param("embed", [V, D], 0.02)
        func lookup(_ ids: MPSGraphTensor, _ b: Int, _ t: Int) -> MPSGraphTensor { n.mm(n.oneHot(ids), n.view(embed, [1, V, D])) }
        let tok = g.placeholder(shape: ns([B, T]), dataType: .int32, name: "tokens")
        var h = lookup(tok, B, T)
        var ctx: MPSGraphTensor? = nil
        var perNode: MPSGraphTensor? = nil
        if kind == .base {
            for l in 0..<LAYERS { h = n.selfBlock("l\(l)", h, B: B, T: T, causal: true, rotary: true, layers: LAYERS) }
        } else {
            let NB = B * NODES
            let cx = g.placeholder(shape: ns([NB, NODE_LEN]), dataType: .int32, name: "context")
            ctx = cx
            var e = lookup(cx, NB, NODE_LEN)
            for l in 0..<4 { e = n.selfBlock("enc\(l)", e, B: NB, T: NODE_LEN, causal: false, rotary: true, layers: 4) }
            e = n.norm("enc.norm", e)
            let queries = n.repeated(n.param("latent.queries", [LATENTS, D], 0.5), times: NB, rows: LATENTS)
            var z = n.attention("latent", queries, e, B: NB, Tq: LATENTS, Tk: NODE_LEN, causal: false, rotary: false, layers: 1)
            perNode = z
            // Each node is encoded alone. Its position among the 8 nodes is added afterwards, so z can be cached.
            let nodePos = n.view(n.param("node.pos", [NODES, D], 0.1), [1, NODES, 1, D])
            z = n.view(n.add(n.view(z, [B, NODES, LATENTS, D]), nodePos), [B, NODES * LATENTS, D])
            var s = n.repeated(n.param("slots", [SLOTS, D], 0.5), times: B, rows: SLOTS)
            let memory = n.norm("memory.norm", z)
            for l in 0..<2 {
                s = n.crossBlock("comp\(l)", s, memory, B: B, Tq: SLOTS, Tk: NODES * LATENTS, layers: 2)
                s = n.selfBlock("comp\(l)", s, B: B, T: SLOTS, causal: false, rotary: false, layers: 2)
            }
            let slots = n.norm("slots.norm", s)
            for l in 0..<3 {
                let a = n.norm("dec\(l).n1", h)
                h = n.add(h, n.attention("dec\(l).att", a, a, B: B, Tq: T, Tk: T, causal: true, rotary: true, layers: 3))
                h = n.crossBlock("dec\(l)", h, slots, B: B, Tq: T, Tk: SLOTS, layers: 3)
                h = n.add(h, n.ffn("dec\(l).ff", n.norm("dec\(l).n2", h), layers: 3))
            }
        }
        h = n.norm("final.norm", h)
        logits = n.mm(h, n.view(n.swap(n.view(embed, [1, V, D]), 1, 2), [1, D, V]))
        net = n; tokens = tok; context = ctx; latents = perNode
    }
}
