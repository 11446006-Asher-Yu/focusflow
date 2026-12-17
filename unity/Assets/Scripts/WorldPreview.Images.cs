using System;
using System.Collections.Generic;
using UnityEngine;

namespace FocusFlow
{
    public sealed partial class WorldPreview
    {
        [Serializable] sealed class ImageData { public string id; public string data; }
        readonly Dictionary<string, Sprite> imageSprites = new();

        public void ReceiveImage(string json)
        {
            if (!embedded || string.IsNullOrEmpty(json) || json.Length > 2000100) return;
            ImageData image;
            byte[] bytes;
            try {
                image = JsonUtility.FromJson<ImageData>(json);
                if (image == null || string.IsNullOrEmpty(image.id) || image.id.Length > 40 || string.IsNullOrEmpty(image.data)) return;
                bytes = Convert.FromBase64String(image.data);
            } catch (Exception exception) when (exception is ArgumentException || exception is FormatException) { return; }
            // PNG dimensions are checked before decoding to keep image allocation bounded.
            if (bytes.Length < 24 || bytes[0] != 137 || bytes[1] != 80 || bytes[2] != 78 || bytes[3] != 71) return;
            int width = PngDimension(bytes, 16), height = PngDimension(bytes, 20);
            if (width < 1 || height < 1 || width > 1024 || height > 1024) return;
            var texture = new Texture2D(2, 2, TextureFormat.RGBA32, false) { filterMode = FilterMode.Bilinear, wrapMode = TextureWrapMode.Clamp };
            if (!texture.LoadImage(bytes, true)) { Destroy(texture); return; }
            var sprite = FullSprite(texture, new Vector2(.5f, .03f));
            if (imageSprites.TryGetValue(image.id, out var old)) { Destroy(old.texture); Destroy(old); }
            imageSprites[image.id] = sprite;
            foreach (var item in objects) ApplyFurnitureImage(item);
        }

        void ApplyFurnitureImage(SpriteRenderer renderer)
        {
            var item = furnishings[renderer];
            if (item.kind == "item" && imageSprites.TryGetValue("item:" + item.item, out var image))
            {
                renderer.sprite = image;
                var solid = renderer.GetComponent<BoxCollider2D>();
                if (solid) {
                    solid.size = new Vector2(image.bounds.size.x * .69f, image.bounds.size.y * .24f);
                    solid.offset = new Vector2(0, solid.size.y * .43f);
                }
            }
            if (item.kind != "frame") return;
            var previous = renderer.transform.Find("Artwork print");
            if (previous) { previous.gameObject.SetActive(false); Destroy(previous.gameObject); }
            if (string.IsNullOrEmpty(item.work) || !imageSprites.TryGetValue("work:" + item.work, out image)) return;
            var print = new GameObject("Artwork print").AddComponent<SpriteRenderer>();
            print.transform.SetParent(renderer.transform, false);
            print.sprite = image;
            float frameHeight = renderer.sprite.bounds.size.y;
            float printWidth = Mathf.Min(.66f, frameHeight * .72f / image.bounds.size.y);
            print.transform.localScale = Vector3.one * printWidth;
            print.transform.localPosition = new Vector3(0, frameHeight * .13f + (frameHeight * .72f - image.bounds.size.y * printWidth) * .5f, 0);
            print.sortingOrder = renderer.sortingOrder + 1;
        }

        static int PngDimension(byte[] bytes, int offset) =>
            bytes[offset] << 24 | bytes[offset + 1] << 16 | bytes[offset + 2] << 8 | bytes[offset + 3];

        void OnDestroy()
        {
            foreach (var image in imageSprites.Values) { Destroy(image.texture); Destroy(image); }
            foreach (var frames in atlas.Values) foreach (var frame in frames) Destroy(frame);
            if (map) Destroy(map);
        }
    }
}
