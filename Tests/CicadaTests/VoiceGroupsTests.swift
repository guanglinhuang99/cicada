import Foundation
import Testing
@testable import Cicada

@Suite struct VoiceGroupsTests {
    private struct Cases: Decodable {
        struct Said: Decodable { var seconds: Double; var windows: [[Float]] }
        var said: [Said]
        var live: [Int]
        var final: [Int]
    }

    private func unit(_ i: Int) -> [Float] {
        var v = [Float](repeating: 0, count: 8)
        v[i] = 1
        return v
    }

    private func say(_ c: inout VoiceClusterer, _ i: Int, _ line: String? = nil, seconds: Double = 3, _ state: VoiceState = VoiceState(),
                     _ edits: VoiceEdits = VoiceEdits()) -> (voice: Int?, changes: [VoiceChange]) {
        let u = c.add(VoiceGroups.spans(seconds).map { VoiceWindow(start: $0.start, end: $0.end, v: unit(i)) }, seconds: seconds, line: line)
        let changes = c.due ? c.regroup(state, edits: edits) : []
        return (c.voice(u), changes)
    }

    @Test func groupsLikeTheOtherPlatforms() throws {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("fixtures/voices/cases.json")
        let cases = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url))
        var c = VoiceClusterer(), live: [Int] = []
        for (i, s) in cases.said.enumerated() {
            let wins = zip(VoiceGroups.spans(s.seconds), s.windows).map { VoiceWindow(start: $0.start, end: $0.end, v: $1) }
            let u = c.add(wins, seconds: s.seconds, line: "l\(i)")
            if c.due { _ = c.regroup() }
            live.append(c.voice(u) ?? -1)
        }
        #expect(live == cases.live)
        _ = c.regroup()
        #expect(cases.said.indices.map { c.voice($0)! } == cases.final)
    }

    @Test func aStrangerIsHeardAtOnceAndAShortFirstLineWaits() {
        var c = VoiceClusterer()
        #expect(say(&c, 0, seconds: 1).voice == nil)
        #expect(say(&c, 0).voice == 0)
        #expect(say(&c, 1).voice == 1)
        #expect(say(&c, 0, seconds: 1).voice == 0)
    }

    @Test func mergedVoicesStayMergedAndMovedLinesStayPut() {
        var c = VoiceClusterer(), state = VoiceState(), edits = VoiceEdits()
        for i in 0..<6 {
            let line = "l\(i)"
            let (voice, changes) = say(&c, i % 3, line, state)
            for x in changes { state.voices[x.line] = x.to }
            state.voices[line] = voice
        }
        #expect(Set(state.voices.values).count == 3)
        c.merge(1, into: 0)
        edits.merged = [0]
        for (k, v) in state.voices where v == 1 { state.voices[k] = 0 }
        state.voices["l2"] = 0
        edits.locked = ["l2"]
        #expect(c.regroup(state, edits: edits).isEmpty)
        #expect(say(&c, 1, "l6", state, edits).voice == 0)
        #expect(say(&c, 2, "l7", state, edits).voice == 2)
    }

    @Test func aKnownVoiceKeepsItsNumber() {
        var c = VoiceClusterer()
        _ = say(&c, 0, "a")
        _ = say(&c, 1, "b")
        let changes = c.regroup(known: { $0[1] > 0.9 ? 0 : nil })
        #expect(c.voice(1) == 0)
        #expect(changes.contains(VoiceChange(line: "b", from: 1, to: 0)))
    }

    @MainActor @Test func theRecordTakesCorrectionsButKeepsWhatThePersonChanged() {
        let store = SessionStore()
        let s = store.begin()
        for (id, voice) in [("a", 1), ("b", 1)] {
            store.append(TranscriptLine(id: id, t: 0, speaker: "them", src: "a full line", dst: nil, srcLang: "en", dstLang: "zh-CN", voice: voice), to: s.id)
        }
        store.setVoice(in: s.id, lineID: "b", 5)
        store.regroup(s.id, [VoiceChange(line: "a", from: 1, to: 2), VoiceChange(line: "b", from: 1, to: 2)])
        #expect(store.session(s.id)?.lines.map(\.voice) == [2, 5])
    }
}
