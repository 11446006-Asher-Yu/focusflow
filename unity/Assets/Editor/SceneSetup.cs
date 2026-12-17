using System;
using System.IO;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;

namespace FocusFlow
{
    internal sealed class SceneSetup : AssetPostprocessor
    {
        const string SceneDirectory = "Assets/Scenes";
        const string ArtDirectory = "Assets/Resources/World/";

        void OnPreprocessTexture()
        {
            if (!assetPath.StartsWith(ArtDirectory, StringComparison.Ordinal)) return;
            var importer = (TextureImporter)assetImporter;
            importer.sRGBTexture = true;
            importer.npotScale = TextureImporterNPOTScale.None;
            importer.mipmapEnabled = false;
            importer.maxTextureSize = 4096;
            importer.wrapMode = TextureWrapMode.Clamp;
            importer.textureCompression = TextureImporterCompression.Uncompressed;
            importer.alphaIsTransparency = true;
        }

        [MenuItem("Tools/FocusFlow/Create preview scenes")]
        public static void CreateScenes()
        {
            Directory.CreateDirectory(SceneDirectory);
            AssetDatabase.Refresh();
            CreateScene(false);
            CreateScene(true);
            EditorBuildSettings.scenes = new[] {
                new EditorBuildSettingsScene(SceneDirectory + "/Campus.unity", true),
                new EditorBuildSettingsScene(SceneDirectory + "/Studio.unity", true)
            };
            EditorSceneManager.OpenScene(SceneDirectory + "/Campus.unity");
        }

        static void CreateScene(bool studio)
        {
            string name = studio ? "Studio" : "Campus";
            string path = $"{SceneDirectory}/{name}.unity";
            if (File.Exists(path)) return;
            var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
            var camera = new GameObject("Map camera", typeof(Camera)).GetComponent<Camera>();
            camera.tag = "MainCamera";
            camera.orthographic = true;
            camera.clearFlags = CameraClearFlags.SolidColor;
            camera.backgroundColor = new Color(.18f, .21f, .18f);
            camera.transform.position = new Vector3(0, 0, -10);
            var world = new GameObject("FocusFlowWorld").AddComponent<WorldPreview>();
            world.Configure(
                camera,
                Resources.Load<Texture2D>($"World/{name}"),
                Resources.Load<Texture2D>("World/CampusPalette"),
                AssetDatabase.LoadAssetAtPath<Shader>("Assets/Shaders/MapPalette.shader"),
                studio);
            EditorSceneManager.SaveScene(scene, path);
        }

        [MenuItem("Tools/FocusFlow/Build Web preview")]
        public static void BuildWeb()
        {
            if (!BuildPipeline.IsBuildTargetSupported(BuildTargetGroup.WebGL, BuildTarget.WebGL))
                throw new InvalidOperationException("Install Web Build Support for this Unity Editor.");
            CreateScenes();
            PlayerSettings.WebGL.template = "PROJECT:FocusFlowEmbed";
            PlayerSettings.WebGL.compressionFormat = WebGLCompressionFormat.Gzip;
            PlayerSettings.WebGL.decompressionFallback = true;
            var report = BuildPipeline.BuildPlayer(new[] {
                SceneDirectory + "/Campus.unity", SceneDirectory + "/Studio.unity"
            }, "Build/Web", BuildTarget.WebGL, BuildOptions.None);
            if (report.summary.result != BuildResult.Succeeded)
                throw new InvalidOperationException($"Web preview build: {report.summary.result}");
        }

        [MenuItem("Tools/FocusFlow/Export map artwork")]
        public static void ExportMaps()
        {
            CreateScenes();
            Directory.CreateDirectory("Build/Art");
            foreach (string name in new[] { "Campus", "Studio" })
            {
                EditorSceneManager.OpenScene($"{SceneDirectory}/{name}.unity");
                var world = UnityEngine.Object.FindAnyObjectByType<WorldPreview>();
                if (!world || !world.Illustration) throw new InvalidOperationException($"Missing {name} map art.");
                Texture2D source = world.Illustration;
                RenderTexture previous = RenderTexture.active;
                RenderTexture target = RenderTexture.GetTemporary(source.width, source.height, 0, RenderTextureFormat.ARGB32);
                var material = world.CreateMapMaterial();
                var image = new Texture2D(source.width, source.height, TextureFormat.RGB24, false);
                try
                {
                    Graphics.Blit(source, target, material);
                    RenderTexture.active = target;
                    image.ReadPixels(new Rect(0, 0, target.width, target.height), 0, 0);
                    File.WriteAllBytes($"Build/Art/{name}.png", image.EncodeToPNG());
                    Debug.Log($"Exported {name} at {image.width} × {image.height}.");
                }
                finally
                {
                    RenderTexture.active = previous;
                    RenderTexture.ReleaseTemporary(target);
                    UnityEngine.Object.DestroyImmediate(image);
                    UnityEngine.Object.DestroyImmediate(material);
                }
            }
            EditorSceneManager.OpenScene(SceneDirectory + "/Campus.unity");
        }
    }
}
