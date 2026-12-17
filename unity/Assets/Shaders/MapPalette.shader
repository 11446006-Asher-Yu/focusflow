Shader "FocusFlow/Map Palette"
{
    Properties
    {
        [PerRendererData] _MainTex ("Map", 2D) = "white" {}
        _Reference ("Original campus colors", 2D) = "white" {}
        _MatchOriginal ("Use original colors", Range(0, 1)) = 1
        _Detail ("Fine detail", Range(0, 1)) = .6
        _Saturation ("Saturation", Range(0, 1)) = .72
        _Contrast ("Contrast", Range(0, 1)) = .92
        _WallStyle ("Wall finish", Float) = 0
        _FloorStyle ("Floor finish", Float) = 0
    }
    SubShader
    {
        Tags { "Queue"="Background" "RenderType"="Opaque" }
        Cull Off Lighting Off ZWrite Off
        Pass
        {
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #include "UnityCG.cginc"
            sampler2D _MainTex, _Reference;
            float4 _MainTex_TexelSize;
            float _MatchOriginal, _Detail, _Saturation, _Contrast;
            float _WallStyle, _FloorStyle;

            struct VertexInput
            {
                float4 vertex : POSITION;
                float2 uv : TEXCOORD0;
            };

            struct FragmentInput
            {
                float4 vertex : SV_POSITION;
                float2 uv : TEXCOORD0;
            };

            FragmentInput vert(VertexInput input)
            {
                FragmentInput output;
                output.vertex = UnityObjectToClipPos(input.vertex);
                output.uv = input.uv;
                return output;
            }

            float luminance(float3 rgb)
            {
                return dot(rgb, float3(.2126, .7152, .0722));
            }

            fixed4 frag(FragmentInput pixel) : SV_Target
            {
                float2 uv = pixel.uv;
                float2 offset = _MainTex_TexelSize.xy * 2;
                float3 current = tex2D(_MainTex, uv).rgb;
                float3 nearby = (
                    tex2D(_MainTex, uv + float2(offset.x, 0)).rgb +
                    tex2D(_MainTex, uv - float2(offset.x, 0)).rgb +
                    tex2D(_MainTex, uv + float2(0, offset.y)).rgb +
                    tex2D(_MainTex, uv - float2(0, offset.y)).rgb) * .25;
                // Transfer only fine luminance so the newer map cannot change the old palette.
                float detail = clamp(luminance(current - nearby), -.07, .07) * _Detail;
                float3 original = tex2D(_Reference, uv).rgb + detail;
                float3 subdued = lerp(luminance(current).xxx, current, _Saturation);
                subdued = lerp(float3(.64, .61, .54), subdued, _Contrast);
                if (_MatchOriginal < .5)
                {
                    float2 mapUV = float2(uv.x, 1 - uv.y);
                    float wall = step(.153, mapUV.x) * step(mapUV.x, .847) * step(.11, mapUV.y) * step(mapUV.y, .357);
                    wall *= 1 - step(.635, mapUV.x) * step(mapUV.x, .807);
                    if (_WallStyle > .5 && wall > .5)
                    {
                        float3 tint = _WallStyle < 1.5 ? float3(.518, .616, .42) : float3(.788, .529, .502);
                        subdued = lerp(subdued, saturate(tint * luminance(subdued) / luminance(tint)), .53);
                    }
                    float t = saturate((mapUV.y - .43) / .46);
                    float floorMask = step(.43, mapUV.y) * step(mapUV.y, .89)
                        * step(lerp(.151, .035, t), mapUV.x) * step(mapUV.x, lerp(.863, .959, t));
                    if (_FloorStyle > .5 && floorMask > .5)
                        subdued = _FloorStyle < 1.5 ? subdued * lerp(float3(1, 1, 1), float3(.416, .267, .192), .56)
                            : 1 - (1 - subdued) * (1 - float3(.957, .867, .698) * .32);
                }
                return fixed4(saturate(lerp(subdued, original, _MatchOriginal)), 1);
            }
            ENDCG
        }
    }
    Fallback "Sprites/Default"
}
