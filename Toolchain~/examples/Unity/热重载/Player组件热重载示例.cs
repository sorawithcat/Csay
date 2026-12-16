using System.IO;
using Csay.Unity;
using UnityEngine;

[RequireComponent(typeof(CsayHotBehaviour))]
public sealed class Player组件热重载示例 : MonoBehaviour
{
    [SerializeField] private TextAsset initialSource = null;
    [SerializeField] private Transform movingObject = null;
    private CsayHotBehaviour logic;
    private string source;
    private string status;
    private int revision;
    private bool compilerAvailable;
    private Vector2 scroll;
    private Vector3 origin;

    private void Start()
    {
        logic = GetComponent<CsayHotBehaviour>();
        compilerAvailable = CsayHotBehaviour.IsSupported && CsayPlayerCompiler.IsAvailable;
        if (!compilerAvailable) status = "游戏内编译需要随包编译器和 Windows 桌面 CoreCLR Player。";
        else status = CsayPlayerCompiler.HasBundledRoslyn
            ? "已携带 C# 编译器，修改代码后点击「保存并编译」。"
            : "精简编译器需要本机安装与 Player 匹配的 .NET SDK。";
        try { source = File.Exists(logic.SourcePath) ? File.ReadAllText(logic.SourcePath) : initialSource?.text ?? ""; }
        catch (IOException ex) { status = ex.Message; }
        if (movingObject != null) origin = movingObject.localPosition;
    }

    private void LateUpdate()
    {
        if (movingObject != null && logic.TryInvoke("读位置", out var value) && value is float position)
            movingObject.localPosition = origin + Vector3.right * position;
    }

    private async void Compile()
    {
        var request = ++revision;
        status = "正在编译…";
        try
        {
            var result = await logic.CompileSourceAsync(source);
            if (this == null || revision != request) return;
            if (result.Success) await logic.WaitForCsayAsync();
            if (this != null && revision == request)
            {
                var action = result.Reused ? "复用已有模块" : "编译完成";
                status = result.Success ? $"{action}，耗时 {result.ElapsedMilliseconds:F1} 毫秒。" : result.Output;
            }
        }
        catch (System.Exception ex)
        {
            if (this != null && revision == request) status = ex.Message;
        }
    }

    private void OnGUI()
    {
        if (logic == null) return;
        GUILayout.BeginArea(new Rect(20, 20, Mathf.Min(680, Screen.width - 40), Screen.height - 40));
        scroll = GUILayout.BeginScrollView(scroll);
        source = GUILayout.TextArea(source ?? "", GUILayout.MinHeight(210));
        GUI.enabled = compilerAvailable;
        if (GUILayout.Button("保存并编译")) Compile();
        GUI.enabled = logic.IsReady;
        if (GUILayout.Button("增加次数")) logic.TryInvoke("增加", out _);
        GUI.enabled = true;
        if (logic.TryInvoke("读次数", out var count)) GUILayout.Label($"次数 {count}");
        if (status != null) GUILayout.Label(status);
        if (logic.LastError != null) GUILayout.Label(logic.LastError);
        if (logic.ModulePath != null) GUILayout.TextField(logic.ModulePath);
        GUILayout.EndScrollView();
        GUILayout.EndArea();
    }
}
