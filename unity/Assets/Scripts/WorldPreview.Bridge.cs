using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using UnityEngine;

namespace FocusFlow
{
    public sealed partial class WorldPreview
    {
        [Serializable] public sealed class PositionData { public float x; public float y; public string facing; }
        [Serializable] public sealed class LandmarkData { public string id; public string title; public float x; public float y; }
        [Serializable] public sealed class PersonData { public string id; public float x; public float y; public string facing; public bool walking; }
        [Serializable] sealed class MarkerData { public string id; public float x; public float y; }
        [Serializable] public sealed class FurnitureData
        {
            public string id;
            public string kind;
            public float x;
            public float y;
            public string work;
            public bool porch;
            public int item;
        }
        [Serializable] public sealed class LayoutData { public string wall; public string floor; public FurnitureData[] objects; }
        [Serializable] public sealed class Configuration
        {
            public bool paused;
            public bool editable;
            public PositionData position;
            public LayoutData layout;
            public string selected;
            public LandmarkData[] places;
            public string conversation;
            public bool playerSpeaking;
            public PersonData[] people;
        }
        [Serializable] sealed class WorldEvent
        {
            public string type = "focusflow-world";
            public string kind;
            public string map;
            public string id;
            public float x;
            public float y;
            public string facing;
            public bool walking;
            public MarkerData[] markers;
        }

        readonly Dictionary<SpriteRenderer, FurnitureData> furnishings = new();
        bool hostPaused;
        bool canDecorate = true;
        bool receivedPosition;
        string layoutSnapshot;
        string hostSelected;
        float lastReport;
        Vector2 externalSteering;
        float lastSteering;
        string hostConversation;
        string localConversation;
        float conversationUntil;
        bool playerSpeaking;
        string Conversation => hostPaused ? hostConversation : Time.unscaledTime < conversationUntil ? localConversation : "";
        sealed class Peer
        {
            public SpriteRenderer body;
            public SpriteRenderer shade;
            public PersonData state;
            public string clip;
            public float started;
        }
        readonly Dictionary<string, Peer> peers = new();

        void LateUpdate()
        {
            if (!player) return;
            foreach (var peer in peers.Values)
            {
                Vector2 target = WorldPoint(peer.state.x, peer.state.y);
                Vector2 before = peer.body.transform.position;
                peer.body.transform.position = Vector2.MoveTowards(before, target, 11 * Mathf.Min(Time.deltaTime, .05f));
                string action = (peer.state.walking && Vector2.Distance(before, target) > .05f ? "walk-" : "rest-") + peer.state.facing;
                if (action != peer.clip) { peer.clip = action; peer.started = Time.unscaledTime; }
                var frames = Frames("player", action);
                if (frames != null) peer.body.sprite = frames[Mathf.FloorToInt((Time.unscaledTime - peer.started) * 24) % 24];
                SetDepth(peer.body);
                peer.shade.transform.position = peer.body.transform.position;
                peer.shade.sortingOrder = peer.body.sortingOrder - 1;
            }
            ReportPosition();
        }

        public void InteractFromHost() { if (!hostPaused && player) Interact(); }

        public void ReceiveSteering(string json)
        {
            if (!embedded || hostPaused || string.IsNullOrEmpty(json) || json.Length > 200) return;
            var point = JsonUtility.FromJson<PositionData>(json);
            if (point == null || !Finite(point.x) || !Finite(point.y)) return;
            externalSteering = Vector2.ClampMagnitude(new Vector2(point.x, point.y), 1);
            lastSteering = Time.unscaledTime;
        }

        public void ReceiveTap(string json)
        {
            if (!embedded || hostPaused || string.IsNullOrEmpty(json) || json.Length > 200) return;
            var point = JsonUtility.FromJson<PositionData>(json);
            if (point == null || !Finite(point.x) || !Finite(point.y) || point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) return;
            SetDestination(view.ScreenToWorldPoint(new Vector3(point.x * Screen.width, (1 - point.y) * Screen.height, -view.transform.position.z)));
        }

#if UNITY_WEBGL && !UNITY_EDITOR
        [DllImport("__Internal")] static extern void FocusFlow_SendEvent(string json);
#endif

        // Authentication and cloud writes remain in the host page. The Unity frame never receives an access token.
        public void ReceiveConfiguration(string json)
        {
            if (!embedded || string.IsNullOrEmpty(json) || json.Length > 200000) return;
            Configuration config;
            try { config = JsonUtility.FromJson<Configuration>(json); }
            catch (ArgumentException) { return; }
            if (config == null) return;
            hostPaused = config.paused;
            hostConversation = config.conversation;
            playerSpeaking = config.playerSpeaking;
            canDecorate = config.editable;
            hostSelected = config.selected;
            if (!studio && config.people != null)
            {
                var keep = new HashSet<string>();
                foreach (var person in config.people)
                {
                    if (string.IsNullOrEmpty(person.id) || !Finite(person.x) || !Finite(person.y) || person.x < 0 || person.x > 100 || person.y < 0 || person.y > 100) continue;
                    keep.Add(person.id);
                    if (!peers.TryGetValue(person.id, out var peer))
                    {
                        Vector2 point = WorldPoint(person.x, person.y);
                        peer = new Peer {
                            body = CreateSprite("Classmate " + person.id, Frames("player", "rest-down")[0], point, 4.9f),
                            shade = CreateSprite("Classmate shadow", shadow.sprite, point, 3.1f)
                        };
                        peers.Add(person.id, peer);
                    }
                    if (person.facing != "up" && person.facing != "down" && person.facing != "left" && person.facing != "right") person.facing = "down";
                    peer.state = person;
                }
                var remove = new List<string>();
                foreach (var entry in peers) if (!keep.Contains(entry.Key)) { Destroy(entry.Value.body.gameObject); Destroy(entry.Value.shade.gameObject); remove.Add(entry.Key); }
                foreach (string id in remove) peers.Remove(id);
            }
            if (!studio && config.places != null)
            {
                foreach (var place in config.places)
                {
                    if (string.IsNullOrEmpty(place.id) || !Finite(place.x) || !Finite(place.y) || place.x < 0 || place.x > 100 || place.y < 0 || place.y > 100) continue;
                    int index = landmarks.FindIndex(item => item.id == place.id);
                    var landmark = (WorldPoint(place.x, place.y), place.title ?? place.id, "", place.id);
                    if (index < 0) landmarks.Add(landmark);
                    else landmarks[index] = landmark;
                }
            }
            if (!receivedPosition && config.position != null && player)
            {
                receivedPosition = true;
                Vector2 position = WorldPoint(config.position.x, config.position.y);
                Vector2 min = studio ? WorldPoint(14, 84) : WorldPoint(5, 96);
                Vector2 max = studio ? WorldPoint(86, 48) : WorldPoint(95, 29);
                if (Finite(position.x) && Finite(position.y) && position.x >= min.x && position.x <= max.x && position.y >= min.y && position.y <= max.y
                    && !Physics2D.OverlapCircle(position, FeetRadius))
                    player.transform.position = position;
                if (config.position.facing == "up" || config.position.facing == "down" || config.position.facing == "left" || config.position.facing == "right")
                    facing = config.position.facing;
                UpdateCamera();
            }
            if (studio && config.layout != null && config.layout.objects != null)
            {
                map.SetFloat("_WallStyle", config.layout.wall == "sage" ? 1 : config.layout.wall == "rose" ? 2 : 0);
                map.SetFloat("_FloorStyle", config.layout.floor == "walnut" ? 1 : config.layout.floor == "birch" ? 2 : 0);
                string snapshot = JsonUtility.ToJson(config.layout);
                if (snapshot != layoutSnapshot)
                {
                    layoutSnapshot = snapshot;
                    dragged = null;
                    foreach (var item in objects)
                    {
                        var blocker = item.GetComponent<Collider2D>();
                        if (blocker) blocker.enabled = false;
                        Destroy(item.gameObject);
                    }
                    objects.Clear();
                    furnishings.Clear();
                    foreach (var item in config.layout.objects)
                    {
                        if (!Finite(item.x) || !Finite(item.y) || string.IsNullOrEmpty(item.id)) continue;
                        float width = FurnitureWidth(item.kind);
                        if (width == 0 || item.x < 0 || item.x > 100 || item.y < 0 || item.y > 100) continue;
                        AddFurniture(item.kind, new Vector2(item.x, item.y), width, item);
                    }
                    Physics2D.SyncTransforms();
                    if (Physics2D.OverlapCircle(player.transform.position, FeetRadius))
                    {
                        Vector2 before = player.transform.position;
                        Rect area = WalkArea();
                        bool placed = false;
                        for (float ring = 1.5f; ring < MapWidth && !placed; ring += 1.5f)
                        for (int angle = 0; angle < 16 && !placed; angle++)
                        {
                            Vector2 candidate = before + new Vector2(Mathf.Cos(angle * Mathf.PI / 8), Mathf.Sin(angle * Mathf.PI / 8)) * ring;
                            if (!area.Contains(candidate) || Physics2D.OverlapCircle(candidate, FeetRadius)) continue;
                            player.transform.position = candidate;
                            destination = null;
                            waypoints.Clear();
                            placed = true;
                        }
                    }
                }
            }
            foreach (var item in objects)
                item.color = furnishings[item].id == config.selected ? new Color(1f, .91f, .7f) : Color.white;
        }

        void ReportPosition()
        {
            if (!embedded || Time.unscaledTime - lastReport < .05f) return;
            lastReport = Time.unscaledTime;
            string nearest = "";
            float distance = 7.4f;
            foreach (var place in landmarks)
            {
                float gap = Vector2.Distance(player.transform.position, place.point);
                if (gap < distance) { nearest = place.id; distance = gap; }
            }
            SendWorldEvent("pose", nearest, player.transform.position);
        }

        void SendWorldEvent(string kind, string id, Vector2? position = null)
        {
#if UNITY_WEBGL && !UNITY_EDITOR
            if (!embedded) return;
            Vector2 point = position ?? (Vector2)player.transform.position;
            var markers = new List<MarkerData>();
            if (kind == "pose" && !studio)
            {
                void Marker(string markerId, Vector2 location)
                {
                    Vector3 viewport = view.WorldToViewportPoint(location);
                    if (viewport.x < -.05f || viewport.x > 1.05f || viewport.y < -.05f || viewport.y > 1.05f) return;
                    markers.Add(new MarkerData { id = markerId, x = viewport.x * 100, y = (1 - viewport.y) * 100 });
                }
                foreach (var place in landmarks) Marker(place.id, place.point);
                foreach (var person in peers) Marker("peer:" + person.Key, person.Value.body.transform.position);
            }
            FocusFlow_SendEvent(JsonUtility.ToJson(new WorldEvent {
                kind = kind, map = studio ? "studio" : "campus", id = id,
                x = (point.x / MapWidth + .5f) * 100,
                y = (.5f - point.y / mapHeight) * 100, facing = facing, walking = clip != null && clip.StartsWith("walk-"), markers = markers.ToArray()
            }));
#endif
        }

        static bool Finite(float value) => !float.IsNaN(value) && !float.IsInfinity(value);
        static float FurnitureWidth(string kind) => kind switch {
            "desk" => 17, "chair" => 9, "plant" => 9.5f, "shelf" => 14, "rug" => 23, "frame" => 8, "item" => 12, _ => 0
        };
    }
}
