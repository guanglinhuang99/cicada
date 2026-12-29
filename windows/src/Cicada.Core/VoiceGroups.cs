namespace Cicada;

public readonly record struct VoiceWindow(double Start, double End, float[] V)
{
    public double Seconds => End - Start;
}

public static class VoiceGroups
{
    public const double Window = 1.6, Hop = 0.8, MinSeconds = 4, Short = 8, Rare = 0.03, Loose = 0.8;
    public const float Stop = 0.42f, Near = 0.36f, Same = 0.6f;
    public const int MaxNodes = 1500;

    public static float Dot(float[] a, float[] b)
    {
        int n = Math.Min(a.Length, b.Length), i = 0;
        var sum = System.Numerics.Vector<float>.Zero;
        for (; i <= n - System.Numerics.Vector<float>.Count; i += System.Numerics.Vector<float>.Count)
            sum += new System.Numerics.Vector<float>(a, i) * new System.Numerics.Vector<float>(b, i);
        var s = System.Numerics.Vector.Sum(sum);
        for (; i < n; i++) s += a[i] * b[i];
        return s;
    }

    public static float[] Normalized(float[] v)
    {
        var n = MathF.Sqrt(Dot(v, v));
        return n > 0 ? Array.ConvertAll(v, x => x / n) : v;
    }

    public static float[] Sum(IReadOnlyList<float[]> vs)
    {
        var sum = (float[])vs[0].Clone();
        for (int k = 1; k < vs.Count; k++) for (int i = 0; i < sum.Length; i++) sum[i] += vs[k][i];
        return sum;
    }

    public static List<(double Start, double End)> Spans(double seconds)
    {
        if (seconds <= Window) return [(0, seconds)];
        var n = (int)Math.Ceiling((seconds - Window) / Hop);
        return Enumerable.Range(0, n + 1).Select(i => (seconds - Window) * i / n).Select(s => (s, s + Window)).ToList();
    }

    public static List<VoiceWindow> Hear(IVoiceprint print, short[] samples)
    {
        var clip = samples.Length > Fbank.MaxSeconds * 16000 ? samples[..(int)(Fbank.MaxSeconds * 16000)] : samples;
        var wins = new List<VoiceWindow>();
        foreach (var (start, end) in Spans(clip.Length / 16000.0))
            if (print.Embed(clip[(int)(start * 16000)..Math.Min(clip.Length, (int)(end * 16000))]) is { } v) wins.Add(new(start, end, v));
        return wins;
    }

    public static int Nearest(float[] v, IReadOnlyList<float[]> centroids)
    {
        int best = 0; var top = float.NegativeInfinity;
        for (int k = 0; k < centroids.Count; k++) if (Dot(v, centroids[k]) is var s && s > top) { top = s; best = k; }
        return best;
    }

    public static List<double> Spoken(IReadOnlyList<VoiceWindow> wins, int[] own, int n)
    {
        var seconds = new double[n];
        for (int i = 0; i < wins.Count; i++)
        {
            var w = wins[i];
            var next = i + 1 < wins.Count ? wins[i + 1].Start : w.End;
            seconds[own[i]] += Math.Min(w.End, Math.Max(w.Start, next)) - w.Start;
        }
        return [.. seconds];
    }

    public static int[] Agglomerate(IReadOnlyList<float[]> vs, IReadOnlyList<int> weights, float stop = Stop)
    {
        int n = vs.Count;
        var open = Enumerable.Repeat(true, n).ToArray();
        var size = weights.Select(w => (float)w).ToArray();
        var members = Enumerable.Range(0, n).Select(i => new List<int> { i }).ToArray();
        var sim = new float[n][];
        for (int i = 0; i < n; i++) sim[i] = new float[n];
        for (int i = 0; i < n; i++) for (int j = 0; j < i; j++) sim[i][j] = sim[j][i] = Dot(vs[i], vs[j]);
        int Closest(int i)
        {
            int b = -1;
            for (int j = 0; j < n; j++) if (j != i && open[j] && (b < 0 || sim[i][j] > sim[i][b])) b = j;
            return b;
        }
        var best = Enumerable.Range(0, n).Select(Closest).ToArray();
        for (int left = n; left > 1; left--)
        {
            int a = -1;
            for (int i = 0; i < n; i++) if (open[i] && best[i] >= 0 && (a < 0 || sim[i][best[i]] > sim[a][best[a]])) a = i;
            if (a < 0 || sim[a][best[a]] < stop) break;
            int b = best[a];
            var all = size[a] + size[b];
            members[a].AddRange(members[b]);
            open[b] = false;
            for (int j = 0; j < n; j++) if (j != a && open[j]) sim[a][j] = sim[j][a] = (sim[a][j] * size[a] + sim[b][j] * size[b]) / all;
            size[a] = all;
            best[a] = Closest(a);
            for (int j = 0; j < n; j++)
            {
                if (j == a || !open[j]) continue;
                if (best[j] == a || best[j] == b) best[j] = Closest(j);
                else if (sim[j][a] > sim[j][best[j]]) best[j] = a;
            }
        }
        var ids = new int[n];
        int k = 0;
        for (int i = 0; i < n; i++) if (open[i]) { foreach (var m in members[i]) ids[m] = k; k++; }
        return ids;
    }

    readonly record struct Run(double Start, double End, int Count, float[] Sum);

    static List<Run> Runs(IReadOnlyList<VoiceWindow> wins)
    {
        var runs = wins.Select(w => new Run(w.Start, w.End, 1, w.V)).ToList();
        for (var limit = 0.75f; ; limit -= 0.05f)
        {
            var next = new List<Run>();
            foreach (var r in runs)
            {
                if (next.Count > 0 && next[^1] is var last && r.Start - last.End < 1 && Dot(Normalized(last.Sum), Normalized(r.Sum)) >= limit)
                    next[^1] = new(last.Start, r.End, last.Count + r.Count, Sum([last.Sum, r.Sum]));
                else next.Add(r);
            }
            runs = next;
            if (runs.Count <= MaxNodes || limit < 0.5f) break;
        }
        while (runs.Count > MaxNodes) runs = runs.Where((_, i) => i % 2 == 0).ToList();
        return runs;
    }

    public static List<float[]> Group(IReadOnlyList<VoiceWindow> wins)
    {
        if (wins.Count == 0) return [];
        var nodes = Runs(wins);
        var ids = Agglomerate(nodes.Select(r => Normalized(r.Sum)).ToList(), nodes.Select(r => r.Count).ToList());
        var centroids = Enumerable.Range(0, ids.Max() + 1).Select(k => Normalized(Sum(nodes.Where((_, i) => ids[i] == k).Select(r => r.Sum).ToList()))).ToList();
        int[] own = [];
        List<double> seconds = [];

        void Tally()
        {
            own = wins.Select(w => Nearest(w.V, centroids)).ToArray();
            seconds = Spoken(wins, own, centroids.Count);
        }
        List<float[]> Voices(int k) => wins.Where((_, i) => own[i] == k).Select(w => w.V).ToList();
        void Merge()
        {
            Tally();
            var like = centroids.Select(a => centroids.Select(b => Dot(a, b)).ToList()).ToList();
            while (true)
            {
                int a = -1, b = -1; float top = 0;
                for (int i = 0; i < like.Count; i++)
                    for (int j = i + 1; j < like.Count; j++)
                        if (like[i][j] is var s && s > top && s >= (Math.Min(seconds[i], seconds[j]) < Short ? Near : Same)) { top = s; a = i; b = j; }
                if (a < 0) break;
                for (int i = 0; i < own.Length; i++) own[i] = own[i] == b ? a : own[i] > b ? own[i] - 1 : own[i];
                if (Voices(a) is { Count: > 0 } vs) centroids[a] = Normalized(Sum(vs));
                seconds[a] += seconds[b];
                centroids.RemoveAt(b);
                seconds.RemoveAt(b);
                like.RemoveAt(b);
                foreach (var row in like) row.RemoveAt(b);
                for (int k = 0; k < centroids.Count; k++) like[a][k] = like[k][a] = Dot(centroids[a], centroids[k]);
            }
            Tally();
        }
        void Settle(Func<int, double, bool> keep)
        {
            double total = seconds.Sum();
            int top = seconds.IndexOf(seconds.Max());
            centroids = Enumerable.Range(0, centroids.Count).Select(k => (k, vs: Voices(k)))
                .Where(x => x.vs.Count > 0 && (x.k == top || keep(x.k, total))).Select(x => Normalized(Sum(x.vs))).ToList();
            Tally();
        }

        Merge();
        for (int pass = 0; pass < 4; pass++) Settle((k, total) => seconds[k] >= Math.Min(MinSeconds, Math.Max(2, total * 0.05)));
        Merge();
        var tight = centroids.Select((c, k) => Voices(k) is { Count: > 0 } vs ? vs.Average(v => (double)Dot(v, c)) : 0).ToList();
        var usual = seconds.Zip(tight, (s, t) => s * t).Sum() / Math.Max(1e-9, seconds.Sum());
        Settle((k, total) => seconds[k] >= total * Rare || total < 120 || tight[k] >= usual * Loose);
        return centroids;
    }
}

public sealed class VoiceState
{
    public Dictionary<string, int> Voices { get; } = [];
    public HashSet<int> Named { get; } = [];

    public VoiceState() { }

    public VoiceState(Session s)
    {
        foreach (var l in s.Lines) if (l.Speaker == "them" && l.Voice is { } v) Voices[l.Id] = v;
        foreach (var k in s.VoiceNames?.Keys ?? Enumerable.Empty<string>()) if (int.TryParse(k, out var v)) Named.Add(v);
    }
}

public readonly record struct VoiceChange(string Line, int? From, int To);

public sealed class VoiceClusterer
{
    public const double First = 3, Again = 6, Share = 0.05, StrangeSeconds = 2;
    public const float Strange = 0.36f;

    sealed class Said { public int From, To; public string? Line; public int? Voice; }

    readonly List<VoiceWindow> wins = [];
    readonly List<Said> said = [];
    List<float[]> centroids = [];
    int[] ids = [];
    double fresh, unlike, total, clock;
    int next;

    int? Closest(IReadOnlyList<Said> parts)
    {
        int? best = null; var top = float.NegativeInfinity;
        if (parts.All(p => p.From == p.To)) return null;
        for (int k = 0; k < centroids.Count; k++)
        {
            float s = 0;
            foreach (var p in parts) for (int i = p.From; i < p.To; i++) s += VoiceGroups.Dot(wins[i].V, centroids[k]) * (float)wins[i].Seconds;
            if (s > top) { top = s; best = k; }
        }
        return best;
    }

    public int Add(IReadOnlyList<VoiceWindow> heard, double seconds, string? line = null)
    {
        var s = new Said { From = wins.Count, To = wins.Count + heard.Count, Line = line };
        foreach (var w in heard)
        {
            fresh += w.Seconds;
            total += w.Seconds;
            if (centroids.Count > 0 && centroids.All(c => VoiceGroups.Dot(c, w.V) < Strange)) unlike += w.Seconds;
            wins.Add(new(clock + w.Start, clock + w.End, w.V));
        }
        clock += seconds;
        s.Voice = !Due && Closest([s]) is { } k ? ids[k] : null;
        said.Add(s);
        return said.Count - 1;
    }

    public int? Voice(int utterance) => said[utterance].Voice;
    public void Place(int utterance, string line) => said[utterance].Line = line;

    public bool Due => total >= First && (centroids.Count == 0 || unlike >= StrangeSeconds || fresh >= Math.Max(Again, total * Share));

    public List<VoiceChange> Regroup(VoiceState? state = null)
    {
        if (wins.Count == 0) return [];
        var now = state ?? new VoiceState();
        fresh = unlike = 0;
        centroids = VoiceGroups.Group(wins);
        var whole = said.Select((s, i) => (s, key: s.Line ?? $"\0{i}")).GroupBy(x => x.key).Select(g => (Key: g.Key, Parts: g.Select(x => x.s).ToList())).ToList();
        var overlap = new Dictionary<(int Cluster, int Voice), double>();
        var own = new Dictionary<string, int>();
        var old = new Dictionary<string, int>();
        foreach (var (key, parts) in whole)
        {
            if (Closest(parts) is not { } k) continue;
            own[key] = k;
            if ((now.Voices.TryGetValue(key, out var known) ? known : parts[0].Voice) is not { } v) continue;
            old[key] = v;
            overlap[(k, v)] = overlap.GetValueOrDefault((k, v)) + parts.Sum(p => Enumerable.Range(p.From, p.To - p.From).Sum(i => wins[i].Seconds));
        }

        var voice = new int?[centroids.Count];
        var taken = new HashSet<int>();
        foreach (var (p, _) in overlap.OrderByDescending(x => x.Value).ThenBy(x => x.Key.Cluster).ThenBy(x => x.Key.Voice))
            if (voice[p.Cluster] is null && taken.Add(p.Voice)) voice[p.Cluster] = p.Voice;
        next = Math.Max(next, now.Voices.Values.Concat(now.Named).Concat(taken).Concat(said.Where(s => s.Voice is not null).Select(s => s.Voice!.Value)).DefaultIfEmpty(-1).Max() + 1);
        ids = voice.Select(v => v ?? next++).ToArray();

        var changes = new List<VoiceChange>();
        foreach (var (key, parts) in whole)
        {
            if (!own.TryGetValue(key, out var k)) continue;
            int? before = old.TryGetValue(key, out var b) ? b : null;
            if (before is { } v && now.Named.Contains(v) && !taken.Contains(v)) continue;
            foreach (var p in parts) p.Voice = ids[k];
            if (before != ids[k] && parts[0].Line is { } line) changes.Add(new(line, before, ids[k]));
        }
        return changes;
    }
}
