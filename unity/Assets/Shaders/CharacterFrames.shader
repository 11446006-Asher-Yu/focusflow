Shader "FocusFlow/Character Frames"
{
    Properties
    {
        [PerRendererData] _MainTex ("Animation sheet", 2D) = "white" {}
        _FramesPerSecond ("Frames per second", Float) = 24
        _FrameOffset ("Frame offset", Float) = 0
        _Saturation ("Saturation", Range(0, 1)) = .9
    }
    SubShader
    {
        Tags { "Queue"="Transparent" "RenderType"="Transparent" "CanUseSpriteAtlas"="False" }
        Cull Off Lighting Off ZWrite Off
        Blend SrcAlpha OneMinusSrcAlpha
        Pass
        {
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #include "UnityCG.cginc"
            sampler2D _MainTex;
            float _FramesPerSecond, _FrameOffset, _Saturation;
            struct VertexInput
            {
                float4 vertex : POSITION;
                float2 uv : TEXCOORD0;
                fixed4 color : COLOR;
            };
            struct FragmentInput
            {
                float4 vertex : SV_POSITION;
                float2 uv : TEXCOORD0;
                fixed4 color : COLOR;
            };
            FragmentInput vert(VertexInput input)
            {
                FragmentInput output;
                output.vertex = UnityObjectToClipPos(input.vertex);
                output.uv = input.uv;
                output.color = input.color;
                return output;
            }
            fixed4 frag(FragmentInput input) : SV_Target
            {
                float frame = fmod(floor(_Time.y * _FramesPerSecond + _FrameOffset), 24);
                float2 cell = float2(fmod(frame, 6), 3 - floor(frame / 6));
                float2 uv = (cell + clamp(input.uv, float2(.5 / 120, .5 / 150),
                                                       float2(119.5 / 120, 149.5 / 150))) / float2(6, 4);
                fixed4 color = tex2D(_MainTex, uv) * input.color;
                float grey = dot(color.rgb, float3(.2126, .7152, .0722));
                color.rgb = lerp(grey.xxx, color.rgb, _Saturation);
                return color;
            }
            ENDCG
        }
    }
}
