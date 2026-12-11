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
    private string sourcePath;
    private string status;
    private bool compiling;
    private bool compilerAvailable;
    private Vector2 scroll;
    private Vector3 origin;

    private void Awake()
    {
        logic = GetComponent<CsayHotBehaviour>();
        compilerAvailable = CsayHotBehaviour.IsSupported && CsayPlayerCompiler.IsAvailable;
        if (!compilerAvailable) status = "游戏内编译需要随包编译器和 Windows 桌面 CoreCLR Player。";
        sourcePath = Path.Combine(Application.persistentDataPath, "Csay", "热重载计数.csay");
        try { source = File.Exists(sourcePath) ? File.ReadAllText(sourcePath) : initialSource?.text ?? ""; }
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
        compiling = true;
        status = "正在编译…";
        try
        {
            var result = await logic.CompileSourceAsync(sourcePath, source);
            if (this != null) status = result.Success ? "编译完成。" : result.Output;
        }
        finally { compiling = false; }
    }

    private void OnGUI()
    {
        GUILayout.BeginArea(new Rect(20, 20, Mathf.Min(680, Screen.width - 40), Screen.height - 40));
        scroll = GUILayout.BeginScrollView(scroll);
        source = GUILayout.TextArea(source ?? "", GUILayout.MinHeight(210));
        GUI.enabled = !compiling && compilerAvailable;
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
