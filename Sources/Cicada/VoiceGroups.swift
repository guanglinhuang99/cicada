import Accelerate
import Foundation

struct VoiceWindow {
    var start: Double
    var end: Double
    var v: [Float]

    var seconds: Double { end - start }
}

enum VoiceGroups {
    static let window = 1.6
    static let hop = 0.8
    static let stop: Float = 0.42
    static let maxNodes = 1500
    static let minSeconds = 4.0
    static let short = 8.0
    static let near: Float = 0.36
    static let same: Float = 0.6
    static let rare = 0.03
    static let loose = 0.8

    static func dot(_ a: [Float], _ b: [Float]) -> Float {
        var out: Float = 0
        vDSP_dotpr(a, 1, b, 1, &out, vDSP_Length(min(a.count, b.count)))
        return out
    }

    static func normalized(_ v: [Float]) -> [Float] {
        let n = dot(v, v).squareRoot()
        guard n > 0 else { return v }
        return vDSP.divide(v, n)
    }

    static func sum(_ vs: [[Float]]) -> [Float] {
        var out = vs[0]
        for v in vs.dropFirst() { vDSP.add(out, v, result: &out) }
        return out
    }

    static func spans(_ seconds: Double) -> [(start: Double, end: Double)] {
        guard seconds > window else { return [(0, seconds)] }
        let n = Int(((seconds - window) / hop).rounded(.up))
        return (0...n).map { let s = (seconds - window) * Double($0) / Double(n); return (s, s + window) }
    }

    static func nearest(_ v: [Float], _ centroids: [[Float]]) -> Int {
        var best = 0, top = -Float.infinity
        for (k, c) in centroids.enumerated() {
            let s = dot(v, c)
            if s > top { top = s; best = k }
        }
        return best
    }

    static func spoken(_ wins: [VoiceWindow], _ own: [Int], _ n: Int) -> [Double] {
        var out = [Double](repeating: 0, count: n)
        for (i, w) in wins.enumerated() {
            let next = i + 1 < wins.count ? wins[i + 1].start : w.end
            out[own[i]] += min(w.end, max(w.start, next)) - w.start
        }
        return out
    }

    static func agglomerate(_ vs: [[Float]], weights: [Int], stop: Float = stop) -> [Int] {
        let n = vs.count
        var open = [Bool](repeating: true, count: n)
        var size = weights.map(Float.init)
        var members = vs.indices.map { [$0] }
        var sim = [Float](repeating: 0, count: n * n)
        for i in 0..<n { for j in 0..<i { let s = dot(vs[i], vs[j]); sim[i * n + j] = s; sim[j * n + i] = s } }
        var best = [Int](repeating: -1, count: n)
        func closest(_ i: Int) -> Int {
            var b = -1
            for j in 0..<n where j != i && open[j] && (b < 0 || sim[i * n + j] > sim[i * n + b]) { b = j }
            return b
        }
        for i in 0..<n { best[i] = closest(i) }
        for _ in 1..<max(n, 1) {
            var a = -1
            for i in 0..<n where open[i] && best[i] >= 0 && (a < 0 || sim[i * n + best[i]] > sim[a * n + best[a]]) { a = i }
            guard a >= 0, sim[a * n + best[a]] >= stop else { break }
            let b = best[a], all = size[a] + size[b]
            members[a] += members[b]
            open[b] = false
            for j in 0..<n where j != a && open[j] {
                let s = (sim[a * n + j] * size[a] + sim[b * n + j] * size[b]) / all
                sim[a * n + j] = s
                sim[j * n + a] = s
            }
            size[a] = all
            best[a] = closest(a)
            for j in 0..<n where j != a && open[j] {
                if best[j] == a || best[j] == b { best[j] = closest(j) } else if sim[j * n + a] > sim[j * n + best[j]] { best[j] = a }
            }
        }
        var out = [Int](repeating: 0, count: n), k = 0
        for i in 0..<n where open[i] {
            for m in members[i] { out[m] = k }
            k += 1
        }
        return out
    }

    private struct Run {
        var start: Double
        var end: Double
        var count: Int
        var sum: [Float]
    }

    private static func runs(_ wins: [VoiceWindow]) -> [Run] {
        var runs = wins.map { Run(start: $0.start, end: $0.end, count: 1, sum: $0.v) }
        var limit: Float = 0.75
        while true {
            var next: [Run] = []
            for r in runs {
                if let last = next.last, r.start - last.end < 1, dot(normalized(last.sum), normalized(r.sum)) >= limit {
                    next[next.count - 1] = Run(start: last.start, end: r.end, count: last.count + r.count, sum: vDSP.add(last.sum, r.sum))
                } else {
                    next.append(r)
                }
            }
            runs = next
            if runs.count <= maxNodes || limit < 0.5 { break }
            limit -= 0.05
        }
        while runs.count > maxNodes { runs = runs.enumerated().filter { $0.offset % 2 == 0 }.map(\.element) }
        return runs
    }

    static func group(_ wins: [VoiceWindow]) -> [[Float]] {
        guard !wins.isEmpty else { return [] }
        let nodes = runs(wins)
        let ids = agglomerate(nodes.map { normalized($0.sum) }, weights: nodes.map(\.count))
        var centroids = (0...ids.max()!).map { k in normalized(sum(nodes.indices.filter { ids[$0] == k }.map { nodes[$0].sum })) }
        var own: [Int] = [], seconds: [Double] = []

        func tally() {
            own = wins.map { nearest($0.v, centroids) }
            seconds = spoken(wins, own, centroids.count)
        }
        func voices(_ k: Int) -> [[Float]] { wins.indices.filter { own[$0] == k }.map { wins[$0].v } }
        func merge() {
            tally()
            var like = centroids.map { a in centroids.map { dot(a, $0) } }
            while true {
                var pair: (a: Int, b: Int)?, top: Float = 0
                for a in like.indices {
                    for b in like.indices.dropFirst(a + 1) {
                        let s = like[a][b]
                        if s > top, s >= (min(seconds[a], seconds[b]) < short ? near : same) { top = s; pair = (a, b) }
                    }
                }
                guard let (a, b) = pair else { break }
                own = own.map { $0 == b ? a : $0 > b ? $0 - 1 : $0 }
                let vs = voices(a)
                if !vs.isEmpty { centroids[a] = normalized(sum(vs)) }
                seconds[a] += seconds[b]
                centroids.remove(at: b)
                seconds.remove(at: b)
                like.remove(at: b)
                for k in like.indices { like[k].remove(at: b) }
                for k in centroids.indices { let s = dot(centroids[a], centroids[k]); like[a][k] = s; like[k][a] = s }
            }
            tally()
        }
        func settle(_ keep: (Int, Double) -> Bool) {
            let total = seconds.reduce(0, +), top = seconds.firstIndex(of: seconds.max()!)!
            centroids = centroids.indices.compactMap { k in
                let vs = voices(k)
                return !vs.isEmpty && (k == top || keep(k, total)) ? normalized(sum(vs)) : nil
            }
            tally()
        }

        merge()
        for _ in 0..<4 { settle { seconds[$0] >= min(minSeconds, max(2, $1 * 0.05)) } }
        merge()
        let tight = centroids.indices.map { k in
            let vs = voices(k)
            return Double(vs.reduce(0) { $0 + dot($1, centroids[k]) }) / Double(max(1, vs.count))
        }
        let usual = zip(seconds, tight).reduce(0) { $0 + $1.0 * $1.1 } / max(1e-9, seconds.reduce(0, +))
        settle { seconds[$0] >= $1 * rare || $1 < 120 || tight[$0] >= usual * loose }
        return centroids
    }
}

struct VoiceEdits: Equatable {
    var locked: Set<String> = []
    var merged: Set<Int> = []
}

struct VoiceState {
    var voices: [String: Int] = [:]
    var named: Set<Int> = []

    init() {}

    init(_ s: Session) {
        for l in s.lines where l.speaker == "them" { voices[l.id] = l.voice }
        named = Set((s.voiceNames ?? [:]).keys.compactMap(Int.init))
    }
}

struct VoiceChange: Equatable {
    var line: String
    var from: Int?
    var to: Int
}

struct VoiceClusterer {
    static let first = 3.0
    static let again = 6.0
    static let share = 0.05
    static let strange: Float = 0.36
    static let strangeSeconds = 2.0

    private struct Said {
        var wins: Range<Int>
        var line: String?
        var voice: Int?
    }

    private var wins: [VoiceWindow] = []
    private var said: [Said] = []
    private(set) var centroids: [[Float]] = []
    private(set) var ids: [Int] = []
    private(set) var spoken: [Double] = []
    private var fresh = 0.0
    private var unlike = 0.0
    private var total = 0.0
    private var clock = 0.0
    private var next = 0

    private func closest(_ ranges: [Range<Int>]) -> Int? {
        var best: Int?, top = -Float.infinity
        for (k, c) in centroids.enumerated() where ranges.contains(where: { !$0.isEmpty }) {
            var s: Float = 0
            for r in ranges { for w in wins[r] { s += VoiceGroups.dot(w.v, c) * Float(w.seconds) } }
            if s > top { top = s; best = k }
        }
        return best
    }

    mutating func add(_ heard: [VoiceWindow], seconds: Double, line: String? = nil) -> Int {
        let from = wins.count
        for w in heard {
            fresh += w.seconds
            total += w.seconds
            if !centroids.isEmpty, centroids.allSatisfy({ VoiceGroups.dot($0, w.v) < Self.strange }) { unlike += w.seconds }
            wins.append(VoiceWindow(start: clock + w.start, end: clock + w.end, v: w.v))
        }
        clock += seconds
        said.append(Said(wins: from..<wins.count, line: line, voice: due ? nil : closest([from..<wins.count]).map { ids[$0] }))
        return said.count - 1
    }

    func voice(_ utterance: Int) -> Int? { said.indices.contains(utterance) ? said[utterance].voice : nil }

    mutating func place(_ utterance: Int, on line: String) {
        if said.indices.contains(utterance) { said[utterance].line = line }
    }

    var due: Bool {
        total >= Self.first && (centroids.isEmpty || unlike >= Self.strangeSeconds || fresh >= max(Self.again, total * Self.share))
    }

    mutating func merge(_ from: Int, into: Int) {
        ids = ids.map { $0 == from ? into : $0 }
        for i in said.indices where said[i].voice == from { said[i].voice = into }
    }

    mutating func regroup(_ now: VoiceState = VoiceState(), edits: VoiceEdits = VoiceEdits(),
                          known: ([Float]) -> Int? = { _ in nil }) -> [VoiceChange] {
        guard !wins.isEmpty else { return [] }
        fresh = 0
        unlike = 0
        centroids = VoiceGroups.group(wins)
        spoken = VoiceGroups.spoken(wins, wins.map { VoiceGroups.nearest($0.v, centroids) }, centroids.count)

        var order: [String] = [], whole: [String: [Int]] = [:]
        for (i, s) in said.enumerated() {
            let key = s.line ?? "\u{0}\(i)"
            if whole[key] == nil { order.append(key) }
            whole[key, default: []].append(i)
        }
        struct Pair: Hashable { var cluster: Int, voice: Int }
        var overlap: [Pair: Double] = [:], heard: [Int: Double] = [:], own: [String: Int] = [:], old: [String: Int] = [:]
        for key in order {
            let parts = whole[key]!
            guard let k = closest(parts.map { said[$0].wins }) else { continue }
            own[key] = k
            guard let v = now.voices[key] ?? said[parts[0]].voice else { continue }
            old[key] = v
            guard !edits.locked.contains(key) else { continue }
            let seconds = parts.reduce(0) { $0 + wins[said[$1].wins].reduce(0) { $0 + $1.seconds } }
            overlap[Pair(cluster: k, voice: v), default: 0] += seconds
            heard[k, default: 0] += seconds
        }

        var voice = centroids.map(known)
        var taken = Set(voice.compactMap { $0 })
        for (p, seconds) in overlap.sorted(by: { ($1.value, $0.key.cluster, $0.key.voice) < ($0.value, $1.key.cluster, $1.key.voice) })
        where voice[p.cluster] == nil && (!taken.contains(p.voice) || edits.merged.contains(p.voice) && seconds >= heard[p.cluster]! * 0.6) {
            voice[p.cluster] = p.voice
            taken.insert(p.voice)
        }
        next = max(next, (Array(now.voices.values) + Array(now.named) + Array(taken) + said.compactMap(\.voice)).max().map { $0 + 1 } ?? 0)
        ids = voice.map { v in
            if let v { return v }
            defer { next += 1 }
            return next
        }

        var out: [VoiceChange] = []
        for key in order {
            guard let k = own[key], !edits.locked.contains(key) else { continue }
            let before = old[key], after = ids[k]
            if let before, now.named.contains(before), !taken.contains(before) { continue }
            for i in whole[key]! { said[i].voice = after }
            if before != after, said[whole[key]![0]].line != nil { out.append(VoiceChange(line: key, from: before, to: after)) }
        }
        return out
    }
}
