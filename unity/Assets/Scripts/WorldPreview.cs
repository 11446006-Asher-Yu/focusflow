using System;
using System.Collections;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;

namespace FocusFlow
{
    public sealed partial class WorldPreview : MonoBehaviour
    {
        [SerializeField] Camera view;
        [SerializeField] Texture2D illustration;
        [SerializeField] Texture2D originalColors;
        [SerializeField] Shader mapShader;
        [SerializeField] bool studio;
        [SerializeField, Range(0f, 1f)] float detail = .6f;
        [SerializeField, Range(0f, 1f)] float studioSaturation = .67f;
        [SerializeField, Range(0f, 1f)] float studioContrast = .92f;
        [SerializeField, Min(1f)] float campusZoom = 2f;

        const float MapWidth = 100f;
        const float FeetRadius = .65f;
        readonly Dictionary<string, Sprite[]> atlas = new();
        readonly Dictionary<string, Sprite> furniture = new();
        readonly List<SpriteRenderer> objects = new();
        readonly List<(Vector2 point, string name, string line, string id)> landmarks = new();
        readonly List<Resident> residents = new();
        sealed class Resident
        {
            public string id;
            public SpriteRenderer renderer;
            public Vector2 home;
            public Vector2 target;
            public string facing = "down";
            public string action;
            public float clipStart;
            public float nextWalk;
            public int stop;
            public int landmark;
        }
        Material map;
        SpriteRenderer player;
        SpriteRenderer shadow;
        float mapHeight;
        float studioZoom = 1f;
        int studioFinish;
        Vector2? destination;
        readonly Queue<Vector2> waypoints = new();
        SpriteRenderer dragged;
        Vector2 dragOffset;
        string facing = "up";
        string clip;
        float clipStart;
        string message;
        Rect menu;
        bool embedded = false;
        InputAction pointerAction;
        Pointer activePointer;
        Vector2? pointerDown;
        Vector2? pointerUp;

        void OnEnable()
        {
            pointerAction = new InputAction("World pointer", InputActionType.Button, "<Pointer>/press");
            pointerAction.started += OnPointerDown;
            pointerAction.canceled += OnPointerUp;
            pointerAction.Enable();
        }

        void OnDisable()
        {
            pointerAction?.Disable();
            pointerAction?.Dispose();
            pointerAction = null;
            pointerDown = pointerUp = null;
        }

        void OnPointerDown(InputAction.CallbackContext context)
        {
            activePointer = context.control?.device as Pointer;
            if (activePointer != null) pointerDown = activePointer.position.ReadValue();
        }

        void OnPointerUp(InputAction.CallbackContext context)
        {
            var device = context.control?.device as Pointer;
            if (device != null && device == activePointer) pointerUp = device.position.ReadValue();
        }

#if UNITY_WEBGL && !UNITY_EDITOR
        [DllImport("__Internal")] static extern int FocusFlow_EmbedMap();
        [DllImport("__Internal")] static extern void FocusFlow_EmbedReady();
#endif

        public void Configure(Camera camera, Texture2D background, Texture2D reference, Shader shader, bool isStudio)
        {
            view = camera;
            illustration = background;
            originalColors = reference;
            mapShader = shader;
            studio = isStudio;
        }

        void Awake()
        {
#if UNITY_WEBGL && !UNITY_EDITOR
            int route = FocusFlow_EmbedMap();
            embedded = route != 0;
            if (route == 2 && !studio)
            {
                enabled = false;
                SceneManager.LoadScene("Studio");
                return;
            }
#endif
            if (!view || !illustration || !mapShader)
            {
                Debug.LogError("FocusFlow preview is missing its imported map or material.", this);
                enabled = false;
                return;
            }

            mapHeight = (float)illustration.height / illustration.width * MapWidth;
            map = CreateMapMaterial();
            var ground = CreateSprite("Map illustration", FullSprite(illustration, new Vector2(.5f, .5f)), Vector2.zero, MapWidth);
            ground.sharedMaterial = map;
            ground.sortingOrder = -4000;

            Application.targetFrameRate = 60;
            if (studio) SetUpStudio();
            else SetUpCampus();

            Vector2 start = studio ? WorldPoint(50, 81) : WorldPoint(48, 88);
            var frames = Frames("player", "rest-up");
            if (frames == null)
            {
                Debug.LogError("The player walk and rest sheets must be imported before previewing.", this);
                enabled = false;
                return;
            }

            player = CreateSprite("Player", frames[0], start, studio ? 9.4f : 4.9f);
            var shade = new Texture2D(32, 16, TextureFormat.RGBA32, false);
            for (int y = 0; y < shade.height; y++)
            for (int x = 0; x < shade.width; x++)
            {
                float radius = new Vector2(2f * x / (shade.width - 1) - 1f, 2f * y / (shade.height - 1) - 1f).sqrMagnitude;
                shade.SetPixel(x, y, new Color(.19f, .15f, .07f, .35f * Mathf.Pow(Mathf.Clamp01(1f - radius), 2f)));
            }
            shade.Apply();
            shadow = CreateSprite("Ground shadow", FullSprite(shade, new Vector2(.5f, .5f)), start, studio ? 6f : 3.1f);
            UpdateCamera();
            if (embedded) StartCoroutine(ShowEmbeddedMap());
        }

        public Texture2D Illustration => illustration;

        IEnumerator ShowEmbeddedMap()
        {
            yield return new WaitForEndOfFrame();
            OnDemandRendering.renderFrameInterval = 1;
#if UNITY_WEBGL && !UNITY_EDITOR
            FocusFlow_EmbedReady();
#endif
        }

        public Material CreateMapMaterial()
        {
            var material = new Material(mapShader);
            material.SetTexture("_MainTex", illustration);
            material.renderQueue = 3000;
            material.SetTexture("_Reference", originalColors ? originalColors : illustration);
            material.SetFloat("_MatchOriginal", studio ? 0f : 1f);
            material.SetFloat("_Detail", detail);
            material.SetFloat("_Saturation", studioSaturation);
            material.SetFloat("_Contrast", studioContrast);
            return material;
        }

        void SetUpStudio()
        {
            CreateWall("Back wall", WorldPoint(50, 44), new Vector2(78, 2.6f));
            CreateWall("Left wall", WorldPoint(12, 64), new Vector2(3, mapHeight * .44f));
            CreateWall("Right wall", WorldPoint(88, 64), new Vector2(3, mapHeight * .44f));
            AddWallForeground("Left wall foreground", new[] { new Vector2(15.3f, 11), new Vector2(15.1f, 43), new Vector2(3.5f, 89), new Vector2(.8f, 84) });
            AddWallForeground("Right wall foreground", new[] { new Vector2(83.9f, 11), new Vector2(86.3f, 43), new Vector2(95.9f, 89), new Vector2(99.3f, 84) });
            AddFurniture("rug", new Vector2(41, 76), 21);
            AddFurniture("desk", new Vector2(35, 65), 16);
            AddFurniture("chair", new Vector2(41, 74), 8);
            AddFurniture("shelf", new Vector2(74, 56), 13);
            AddFurniture("plant", new Vector2(66, 70), 8);
            AddFurniture("frame", new Vector2(40, 31), 7);
        }

        void SetUpCampus()
        {
            AddObstacle(16, 22, 25, 15);
            AddObstacle(84, 25, 20, 19);
            AddObstacle(44, 45, 6.4f, 8.8f);
            AddObstacle(87, 61, 9, 14);
            AddObstacle(8, 78, 9, 19);
            AddObstacle(89, 89, 9, 17);
            AddObstacle(0, 61, 9, 12);
            AddObstacle(48, 65, 7, 7.5f);
            AddResident("teacher", new Vector2(24, 41), "Teacher", "Start with a clear example from the lesson.");
            AddResident("junior", new Vector2(50, 79), "Junior", "How would you explain your work to a visitor?");
            AddResident("librarian", new Vector2(77, 49), "Librarian", "The library is a good place to look for an example.");
            landmarks.Add((WorldPoint(65, 77), "Studio entrance", "", "studios"));
            landmarks.Add((WorldPoint(33, 48), "Noticeboard", "Course announcements are posted here.", "notices"));
            landmarks.Add((WorldPoint(41, 80), "Exhibition", "Discover work shared by other learners.", "exhibit"));
            landmarks.Add((WorldPoint(60, 69), "Learning mailbox", "Questions and replies from your course community.", "mailbox"));
        }

        void AddResident(string id, Vector2 percent, string name, string line)
        {
            Vector2 point = WorldPoint(percent.x, percent.y);
            var frames = Frames(id, "rest-down");
            if (frames == null) throw new InvalidOperationException($"Missing {id} rest-down atlas.");
            var renderer = CreateSprite(name, frames[0], point, 4.1f);
            SetDepth(renderer);
            residents.Add(new Resident {
                id = id, renderer = renderer, home = point, target = point,
                nextWalk = Time.time + 4 + residents.Count * 2,
                clipStart = Time.unscaledTime - residents.Count * .21f,
                landmark = landmarks.Count
            });
            landmarks.Add((point, name, line, id == "teacher" ? "studio" : id == "junior" ? "plaza" : "library"));
        }

        void UpdateResidents()
        {
            foreach (var resident in residents)
            {
                Vector2 before = resident.renderer.transform.position;
                bool nearPlayer = Vector2.Distance(before, player.transform.position) < 6f;
                if (!nearPlayer && Time.time >= resident.nextWalk && Vector2.Distance(before, resident.target) < .08f)
                {
                    // Small independent loops keep each resident close to their interaction area.
                    Vector2[] stops = { new(3, 0), new(3, -2), new(0, -2), Vector2.zero };
                    resident.target = resident.home + stops[resident.stop++ % stops.Length];
                    resident.nextWalk = float.PositiveInfinity;
                }
                Vector2 step = nearPlayer ? Vector2.zero : Vector2.ClampMagnitude(resident.target - before, 2.8f * Mathf.Min(Time.deltaTime, .04f));
                Vector2 after = MoveFeet(before, step);
                bool walking = (after - before).sqrMagnitude > .000001f;
                if (walking)
                {
                    Vector2 direction = after - before;
                    resident.facing = Mathf.Abs(direction.x) > Mathf.Abs(direction.y)
                        ? direction.x < 0 ? "left" : "right" : direction.y < 0 ? "down" : "up";
                    resident.renderer.transform.position = after;
                }
                if (!nearPlayer && (Vector2.Distance(after, resident.target) < .08f || (!walking && step.sqrMagnitude > 0)))
                {
                    resident.target = after;
                    if (float.IsPositiveInfinity(resident.nextWalk)) resident.nextWalk = Time.time + 3f + resident.landmark;
                }
                string action = (walking ? "walk-" : "rest-") + resident.facing;
                if (!walking && Conversation == resident.id)
                    action = resident.id == "teacher" ? "explain" : resident.id == "junior" ? "wave" : "read";
                if (resident.action != action) { resident.action = action; resident.clipStart = Time.unscaledTime; }
                Sprite[] frames = Frames(resident.id, action);
                if (frames != null) resident.renderer.sprite = frames[Mathf.FloorToInt((Time.unscaledTime - resident.clipStart) * 24f) % frames.Length];
                SetDepth(resident.renderer);
                var place = landmarks[resident.landmark];
                landmarks[resident.landmark] = (after, place.name, place.line, place.id);
            }
        }

        void AddFurniture(string kind, Vector2 percent, float width, FurnitureData data = null)
        {
            if (!furniture.TryGetValue(kind, out var sprite))
            {
                var image = kind == "item" ? Texture2D.whiteTexture : Resources.Load<Texture2D>($"World/Furniture/{kind}");
                if (!image) return;
                sprite = FullSprite(image, new Vector2(.5f, .03f));
                furniture.Add(kind, sprite);
            }
            var prop = CreateSprite(kind, sprite, WorldPoint(percent.x, percent.y), width);
            objects.Add(prop);
            furnishings.Add(prop, data ?? new FurnitureData { id = "default-" + kind, kind = kind, x = percent.x, y = percent.y });
            ApplyFurnitureImage(prop);
            SetDepth(prop);
            if (kind == "rug") { prop.sortingOrder = -2200; return; }
            if (kind == "frame") return;
            // Only the floor footprint is solid; the visible top extends behind it.
            var blocker = prop.gameObject.AddComponent<BoxCollider2D>();
            blocker.size = new Vector2(prop.sprite.bounds.size.x * .69f, prop.sprite.bounds.size.y * (kind == "plant" ? .2f : .24f));
            blocker.offset = new Vector2(0, blocker.size.y * .43f);
        }

        void Update()
        {
            if (!player) return;
            if (hostPaused) { destination = null; waypoints.Clear(); pointerDown = pointerUp = null; dragged = null; DrawPlayer(false); UpdateResidents(); return; }
            if (Pressed(Key.Tab))
            {
                if (embedded) { SendWorldEvent("route", studio ? "campus" : "studios"); return; }
                if (SceneManager.sceneCountInBuildSettings > 1)
                    SceneManager.LoadScene(studio ? "Campus" : "Studio");
                return;
            }

            if (Pressed(Key.E)) Interact();
            if (studio && Pressed(Key.F)) CycleFinish();
            PointerInput();

            Vector2 current = player.transform.position;
            var keyboard = new Vector2(
                Axis(Key.D, Key.RightArrow) - Axis(Key.A, Key.LeftArrow),
                Axis(Key.W, Key.UpArrow) - Axis(Key.S, Key.DownArrow));
            if (Time.unscaledTime - lastSteering < .2f && externalSteering.sqrMagnitude > .001f) keyboard = externalSteering;
            if (keyboard != Vector2.zero) { destination = null; waypoints.Clear(); }
            float stride = 11f * Mathf.Min(Time.deltaTime, .04f);
            Vector2 step = Vector2.ClampMagnitude(keyboard, 1) * stride;
            if (destination.HasValue)
            {
                step = Vector2.ClampMagnitude(destination.Value - current, stride);
                if (step.sqrMagnitude < .0001f) destination = waypoints.Count > 0 ? waypoints.Dequeue() : null;
            }

            Vector2 next = MoveFeet(current, step);
            bool walking = (next - current).sqrMagnitude > .000001f;
            if (walking)
            {
                Vector2 direction = next - current;
                facing = Mathf.Abs(direction.x) > Mathf.Abs(direction.y)
                    ? direction.x < 0 ? "left" : "right"
                    : direction.y < 0 ? "down" : "up";
                player.transform.position = next;
            }
            else if (step.sqrMagnitude > 0) { destination = null; waypoints.Clear(); }

            DrawPlayer(walking);
            UpdateResidents();
            UpdateCamera();
        }

        void DrawPlayer(bool walking)
        {
            string nextClip = (walking ? "walk-" : "rest-") + facing;
            if (!walking && !string.IsNullOrEmpty(Conversation)) nextClip = playerSpeaking ? "reply" : "listen";
            if (clip != nextClip) { clip = nextClip; clipStart = Time.unscaledTime; }
            Sprite[] frames = Frames("player", clip);
            if (frames != null)
                player.sprite = frames[Mathf.FloorToInt((Time.unscaledTime - clipStart) * 24f) % frames.Length];
            SetDepth(player);
            shadow.transform.position = player.transform.position;
            shadow.sortingOrder = player.sortingOrder - 1;
        }

        Vector2 MoveFeet(Vector2 point, Vector2 step)
        {
            // Use separate axes so the avatar can slide along a wall instead of stopping on a diagonal.
            foreach (var axis in new[] { new Vector2(step.x, 0), new Vector2(0, step.y) })
            {
                if (axis.sqrMagnitude == 0) continue;
                Vector2 candidate = point + axis;
                Vector2 min = studio ? WorldPoint(14, 84) : WorldPoint(5, 96);
                Vector2 max = studio ? WorldPoint(86, 48) : WorldPoint(95, 29);
                if (candidate.x < min.x || candidate.x > max.x || candidate.y < min.y || candidate.y > max.y) continue;
                if (!Physics2D.CircleCast(point, FeetRadius, axis.normalized, axis.magnitude))
                    point = candidate;
            }
            return point;
        }

        void PointerInput()
        {
            var pointer = activePointer ?? Pointer.current;
            if (pointer == null) return;
            if (pointerDown.HasValue)
            {
                Vector2 down = pointerDown.Value;
                pointerDown = null;
                if (!menu.Contains(new Vector2(down.x, Screen.height - down.y))) BeginPointerAt(PointerWorld(down));
            }
            Vector2 screen = pointerUp ?? pointer.position.ReadValue();
            bool released = pointerUp.HasValue || !pointer.press.isPressed;
            pointerUp = null;
            if (!dragged) return;
            MoveFurnitureTo(PointerWorld(screen));
            if (released)
            {
                SendWorldEvent("move", furnishings[dragged].id, dragged.transform.position);
                dragged = null;
            }
        }

        Vector2 PointerWorld(Vector2 screen) => view.ScreenToWorldPoint(new Vector3(screen.x, screen.y, -view.transform.position.z));

        void BeginPointerAt(Vector2 point)
        {
            dragged = null;
            if (studio)
            {
                foreach (var item in objects)
                {
                    if (!item.bounds.Contains(new Vector3(point.x, point.y, item.bounds.center.z))) continue;
                    if (dragged && item.sortingOrder < dragged.sortingOrder) continue;
                    dragged = item;
                }
            }
            if (dragged && !canDecorate)
            {
                if (!string.IsNullOrEmpty(furnishings[dragged].work)) SendWorldEvent("work", furnishings[dragged].work);
                dragged = null;
                destination = null;
                return;
            }
            if (dragged)
            {
                destination = null;
                waypoints.Clear();
                dragOffset = (Vector2)dragged.transform.position - point;
                hostSelected = furnishings[dragged].id;
                SendWorldEvent("select", furnishings[dragged].id);
            }
            else if (studio && canDecorate && !string.IsNullOrEmpty(hostSelected))
            {
                dragged = objects.Find(item => furnishings[item].id == hostSelected);
                if (!dragged) return;
                destination = null;
                waypoints.Clear();
                dragOffset = Vector2.zero;
                MoveFurnitureTo(point);
                SendWorldEvent("move", furnishings[dragged].id, dragged.transform.position);
                dragged = null;
            }
            else SetDestination(point);
        }

        Rect WalkArea()
        {
            Vector2 min = studio ? WorldPoint(14, 84) : WorldPoint(5, 96);
            Vector2 max = studio ? WorldPoint(86, 48) : WorldPoint(95, 29);
            return new Rect(min, max - min);
        }

        void SetDestination(Vector2 point)
        {
            Physics2D.SyncTransforms();
            waypoints.Clear();
            foreach (var corner in FeetNavigation.Route(player.transform.position, point, WalkArea(), FeetRadius)) waypoints.Enqueue(corner);
            destination = waypoints.Count > 0 ? waypoints.Dequeue() : null;
            if (!destination.HasValue) SendWorldEvent("notice", "blocked");
        }

        void MoveFurnitureTo(Vector2 point)
        {
            bool frame = furnishings[dragged].kind == "frame";
            Vector2 candidate = point + dragOffset;
            bool porch = furnishings[dragged].kind == "plant" && (.5f - candidate.y / mapHeight) * 100 >= 87;
            bool leftPorch = candidate.x < 0;
            Vector2 min = frame ? WorldPoint(18, 35) : porch ? WorldPoint(leftPorch ? 23 : 59, 93) : WorldPoint(14, 84);
            Vector2 max = frame ? WorldPoint(59, 20) : porch ? WorldPoint(leftPorch ? 41 : 77, 88) : WorldPoint(86, 47);
            Vector2 before = dragged.transform.position;
            dragged.transform.position = new Vector2(Mathf.Clamp(candidate.x, min.x, max.x), Mathf.Clamp(candidate.y, min.y, max.y));
            Collider2D collider = dragged.GetComponent<Collider2D>();
            if (collider)
            {
                Physics2D.SyncTransforms();
                if (Vector2.Distance(collider.ClosestPoint(player.transform.position), player.transform.position) < FeetRadius)
                    dragged.transform.position = before;
                Physics2D.SyncTransforms();
            }
            if (furnishings[dragged].kind != "rug") SetDepth(dragged);
        }

        void Interact()
        {
            if (studio) return;
            var best = (point: Vector2.zero, name: "", line: "", id: "");
            float distance = 7.4f;
            foreach (var place in landmarks)
            {
                float gap = Vector2.Distance(player.transform.position, place.point);
                if (gap > distance) continue;
                distance = gap;
                best = place;
            }
            if (embedded && !string.IsNullOrEmpty(best.id)) { SendWorldEvent("interact", best.id); return; }
            if (best.id == "studios")
            {
                if (SceneManager.sceneCountInBuildSettings > 1) SceneManager.LoadScene("Studio");
                return;
            }
            localConversation = best.id == "studio" ? "teacher" : best.id == "plaza" ? "junior" : best.id == "library" ? "librarian" : "";
            conversationUntil = Time.unscaledTime + 4;
            message = string.IsNullOrEmpty(best.name) ? null : best.name + "  " + best.line;
        }

        void AddWallForeground(string name, Vector2[] outline)
        {
            var vertices = new Vector3[outline.Length];
            var uv = new Vector2[outline.Length];
            for (int i = 0; i < outline.Length; i++)
            {
                vertices[i] = WorldPoint(outline[i].x, outline[i].y);
                uv[i] = new Vector2(outline[i].x / 100, 1 - outline[i].y / 100);
            }
            var mesh = new Mesh { name = name, vertices = vertices, uv = uv, triangles = new[] { 0, 1, 2, 0, 2, 3 } };
            mesh.RecalculateBounds();
            var layer = new GameObject(name, typeof(MeshFilter), typeof(MeshRenderer));
            layer.GetComponent<MeshFilter>().sharedMesh = mesh;
            var renderer = layer.GetComponent<MeshRenderer>();
            renderer.sharedMaterial = map;
            renderer.sortingOrder = 5000;
        }

        void CycleFinish()
        {
            studioFinish = (studioFinish + 1) % 3;
            map.SetFloat("_Contrast", studioFinish == 1 ? .81f : studioContrast);
            map.SetFloat("_Saturation", studioFinish == 2 ? .47f : studioSaturation);
        }

        void OnGUI()
        {
            if (embedded || !enabled) return;
            menu = new Rect(10, 10, Mathf.Min(Screen.width - 20f, 440f), message == null ? 42f : 80f);
            GUI.BeginGroup(menu, GUI.skin.box);
            if (GUI.Button(new Rect(8, 8, 92, 25), studio ? "Campus" : "Studio") && SceneManager.sceneCountInBuildSettings > 1)
                SceneManager.LoadScene(studio ? "Campus" : "Studio");
            if (studio)
            {
                if (GUI.Button(new Rect(108, 8, 106, 25), "Wood tone")) CycleFinish();
            }
            else if (GUI.Button(new Rect(108, 8, 106, 25), "Interact (E)")) Interact();
            if (message != null) GUI.Label(new Rect(8, 41, menu.width - 14, 30), message);
            GUI.EndGroup();
        }

        void UpdateCamera()
        {
            float aspect = Mathf.Max(.05f, view.aspect);
            float width = MapWidth * .5f;
            float height = mapHeight * .5f;
            if (studio)
            {
                float fit = Mathf.Max(height, width / aspect);
                view.orthographicSize = fit / studioZoom;
            }
            float halfHeight = studio ? view.orthographicSize : Mathf.Min(height, width / aspect) / campusZoom;
            float halfWidth = halfHeight * aspect;
            view.orthographicSize = halfHeight;
            Vector2 target = dragged ? dragged.transform.position : player.transform.position;
            view.transform.position = new Vector3(
                halfWidth >= width ? 0 : Mathf.Clamp(target.x, -width + halfWidth, width - halfWidth),
                halfHeight >= height ? 0 : Mathf.Clamp(target.y, -height + halfHeight, height - halfHeight), -10);
        }

        public void ReceiveZoom(string value)
        {
            if (!studio || !embedded) return;
            if (float.TryParse(value, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out float next) && !float.IsNaN(next))
                studioZoom = Mathf.Clamp(next, 1, 12);
        }

        Sprite[] Frames(string actor, string action)
        {
            string key = actor + "/" + action;
            if (atlas.TryGetValue(key, out var frames)) return frames;
            var sheet = Resources.Load<Texture2D>("World/Actors/" + key);
            if (!sheet || sheet.width != 720 || sheet.height != 600) return null;
            frames = new Sprite[24];
            for (int index = 0; index < frames.Length; index++)
            {
                var rect = new Rect((index % 6) * 120, (3 - index / 6) * 150, 120, 150);
                frames[index] = Sprite.Create(sheet, rect, new Vector2(.5f, .04f), 120, 0, SpriteMeshType.FullRect);
            }
            atlas.Add(key, frames);
            return frames;
        }

        static Sprite FullSprite(Texture2D texture, Vector2 pivot) =>
            Sprite.Create(texture, new Rect(0, 0, texture.width, texture.height), pivot, texture.width, 0, SpriteMeshType.FullRect);

        static SpriteRenderer CreateSprite(string name, Sprite sprite, Vector2 position, float width)
        {
            var renderer = new GameObject(name, typeof(SpriteRenderer)).GetComponent<SpriteRenderer>();
            renderer.sprite = sprite;
            renderer.transform.position = position;
            renderer.transform.localScale = Vector3.one * width;
            return renderer;
        }

        void AddObstacle(float x, float y, float rx, float ry)
        {
            var shape = new GameObject("Campus obstacle").AddComponent<PolygonCollider2D>();
            shape.transform.position = WorldPoint(x, y);
            var points = new Vector2[24];
            for (int i = 0; i < points.Length; i++)
            {
                float angle = i * (2 * Mathf.PI / points.Length);
                points[i] = new Vector2(Mathf.Cos(angle) * rx, Mathf.Sin(angle) * ry * mapHeight / 100);
            }
            shape.SetPath(0, points);
        }

        static void CreateWall(string name, Vector2 point, Vector2 size)
        {
            var wall = new GameObject(name).AddComponent<BoxCollider2D>();
            wall.transform.position = point;
            wall.size = size;
        }

        Vector2 WorldPoint(float x, float y) =>
            new Vector2((x / 100f - .5f) * MapWidth, (.5f - y / 100f) * mapHeight);

        static void SetDepth(SpriteRenderer sprite)
        {
            sprite.sortingOrder = Mathf.RoundToInt(-sprite.transform.position.y * 30);
            if (sprite.transform.childCount > 0)
                foreach (var child in sprite.GetComponentsInChildren<SpriteRenderer>())
                    if (child != sprite) child.sortingOrder = sprite.sortingOrder + 1;
        }
        static bool Pressed(Key key) => Keyboard.current != null && Keyboard.current[key].wasPressedThisFrame;
        static int Axis(Key key, Key arrow) => Keyboard.current != null && (Keyboard.current[key].isPressed || Keyboard.current[arrow].isPressed) ? 1 : 0;
    }
}
