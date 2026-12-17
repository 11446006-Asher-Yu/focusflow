using System.Collections.Generic;
using UnityEngine;

namespace FocusFlow
{
    public static class FeetNavigation
    {
        const float Grid = 1.2f;

        public static List<Vector2> Route(Vector2 start, Vector2 goal, Rect area, float radius)
        {
            var result = new List<Vector2>();
            if (!Inside(start, area) || !Inside(goal, area) || Physics2D.OverlapCircle(goal, radius)) return result;
            if (Clear(start, goal, radius)) { result.Add(goal); return result; }
            int columns = Mathf.CeilToInt(area.width / Grid) + 1;
            int rows = Mathf.CeilToInt(area.height / Grid) + 1;
            int count = columns * rows;
            var cost = new float[count];
            var parent = new int[count];
            var closed = new bool[count];
            var queued = new bool[count];
            var open = new List<int>();
            Vector2 Point(int index) => area.min + new Vector2(index % columns, index / columns) * Grid;
            bool Free(int index) => Inside(Point(index), area) && !Physics2D.OverlapCircle(Point(index), radius);
            int Closest(Vector2 point)
            {
                int cx = Mathf.Clamp(Mathf.RoundToInt((point.x - area.xMin) / Grid), 0, columns - 1);
                int cy = Mathf.Clamp(Mathf.RoundToInt((point.y - area.yMin) / Grid), 0, rows - 1);
                int best = -1;
                float distance = float.PositiveInfinity;
                for (int y = Mathf.Max(0, cy - 3); y <= Mathf.Min(rows - 1, cy + 3); y++)
                for (int x = Mathf.Max(0, cx - 3); x <= Mathf.Min(columns - 1, cx + 3); x++)
                {
                    int candidate = y * columns + x;
                    float gap = (Point(candidate) - point).sqrMagnitude;
                    if (gap >= distance || !Free(candidate) || !Clear(point, Point(candidate), radius)) continue;
                    best = candidate;
                    distance = gap;
                }
                return best;
            }
            int first = Closest(start), last = Closest(goal);
            if (first < 0 || last < 0) return result;
            for (int i = 0; i < count; i++) { cost[i] = float.PositiveInfinity; parent[i] = -1; }
            cost[first] = 0;
            open.Add(first);
            queued[first] = true;
            while (open.Count > 0)
            {
                int pick = 0;
                float rank = float.PositiveInfinity;
                for (int i = 0; i < open.Count; i++)
                {
                    float score = cost[open[i]] + Vector2.Distance(Point(open[i]), Point(last));
                    if (score < rank) { rank = score; pick = i; }
                }
                int current = open[pick];
                open.RemoveAt(pick);
                queued[current] = false;
                if (current == last)
                {
                    var reverse = new List<Vector2> { goal };
                    for (int id = last; id >= 0; id = parent[id]) reverse.Add(Point(id));
                    reverse.Add(start);
                    reverse.Reverse();
                    // Keep long clear segments, with every shortcut checked against the feet radius.
                    int from = 0;
                    while (from < reverse.Count - 1)
                    {
                        int to = reverse.Count - 1;
                        while (to > from + 1 && !Clear(reverse[from], reverse[to], radius)) to--;
                        result.Add(reverse[to]);
                        from = to;
                    }
                    return result;
                }
                closed[current] = true;
                int x0 = current % columns, y0 = current / columns;
                for (int dy = -1; dy <= 1; dy++)
                for (int dx = -1; dx <= 1; dx++)
                {
                    if (dx == 0 && dy == 0) continue;
                    int x = x0 + dx, y = y0 + dy;
                    if (x < 0 || x >= columns || y < 0 || y >= rows) continue;
                    int next = y * columns + x;
                    if (closed[next] || !Free(next) || !Clear(Point(current), Point(next), radius)) continue;
                    float candidate = cost[current] + Vector2.Distance(Point(current), Point(next));
                    if (candidate >= cost[next]) continue;
                    cost[next] = candidate;
                    parent[next] = current;
                    if (!queued[next]) { open.Add(next); queued[next] = true; }
                }
            }
            return result;
        }

        static bool Inside(Vector2 point, Rect area) => point.x >= area.xMin && point.x <= area.xMax && point.y >= area.yMin && point.y <= area.yMax;
        public static bool Clear(Vector2 from, Vector2 to, float radius) =>
            (to - from).sqrMagnitude < .000001f || !Physics2D.CircleCast(from, radius, (to - from).normalized, Vector2.Distance(from, to));
    }
}
