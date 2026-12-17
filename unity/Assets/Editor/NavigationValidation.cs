using System;
using System.Collections.Generic;
using System.IO;
using UnityEditor;
using UnityEngine;

namespace FocusFlow
{
    public static class NavigationValidation
    {
        // Keep test geometry far from the authored maps; never save it to a scene.
        [MenuItem("Tools/FocusFlow/Validate feet navigation")]
        public static void Run()
        {
            if (EditorApplication.isPlaying) throw new InvalidOperationException("Stop Play before validating.");
            var origin = new Vector2(1000, 1000);
            var area = new Rect(origin - Vector2.one * 10, Vector2.one * 20);
            const float radius = .65f;
            var start = origin + new Vector2(-7, 0);
            var goal = origin + new Vector2(7, 0);
            var root = new GameObject("Temporary navigation validation") { hideFlags = HideFlags.HideAndDontSave };
            var wall = root.AddComponent<BoxCollider2D>();
            var checks = new List<string>();
            try
            {
                wall.enabled = false;
                Physics2D.SyncTransforms();
                Check(FeetNavigation.Route(start, goal, area, radius).Count == 1, "clear floor goes straight", checks);
                wall.enabled = true;
                root.transform.position = origin;
                wall.size = new Vector2(2, 8);
                Physics2D.SyncTransforms();
                var path = FeetNavigation.Route(start, goal, area, radius);
                Check(path.Count >= 2 && path[path.Count - 1] == goal, "furniture detour reaches exact target", checks);
                var before = start;
                foreach (var corner in path)
                {
                    Check(FeetNavigation.Clear(before, corner, radius), "detour segment clears feet radius", checks);
                    before = corner;
                }
                Check(FeetNavigation.Route(start, origin, area, radius).Count == 0, "occupied destination rejected", checks);
                wall.size = new Vector2(2, 24);
                Physics2D.SyncTransforms();
                Check(FeetNavigation.Route(start, goal, area, radius).Count == 0, "sealed wall cannot be crossed", checks);
                root.transform.position = origin + Vector2.up * 7;
                wall.size = new Vector2(2, 2);
                Physics2D.SyncTransforms();
                Check(FeetNavigation.Route(start, goal, area, radius).Count == 1, "moving furniture opens previous route", checks);
                Check(FeetNavigation.Route(start, goal + Vector2.right * 10, area, radius).Count == 0, "outside map rejected", checks);
                Directory.CreateDirectory("Temp");
                File.WriteAllLines("Temp/navigation-validation.txt", checks);
                Debug.Log("FOCUSFLOW_NAVIGATION_OK " + checks.Count + " assertions");
            }
            finally
            {
                UnityEngine.Object.DestroyImmediate(root);
                Physics2D.SyncTransforms();
            }
        }

        static void Check(bool passed, string name, List<string> checks)
        {
            if (!passed) throw new InvalidOperationException("Navigation validation failed: " + name);
            checks.Add("PASS " + name);
        }
    }
}
