using Csay.Unity;
using UnityEngine;

[RequireComponent(typeof(CsayHotScript))]
public sealed class 订单热重载示例 : MonoBehaviour
{
    private CsayHotScript rules;
    private System.Func<int, int, int> price;
    private int quantity = 3;
    private string result = "点击结算";

    private void Awake()
    {
        rules = GetComponent<CsayHotScript>();
        price = rules.Bind<int, int, int>("应付金额");
    }

    private void OnGUI()
    {
        GUILayout.BeginArea(new Rect(20, 20, Mathf.Min(680, Screen.width - 40), Screen.height - 40));
        GUILayout.Label($"购物车有 {quantity} 件商品，每件 30 元");
        GUILayout.BeginHorizontal();
        if (GUILayout.Button("少一件") && quantity > 0) quantity--;
        if (GUILayout.Button("多一件")) quantity++;
        var enabledBefore = GUI.enabled;
        GUI.enabled = enabledBefore && rules.IsReady;
        if (GUILayout.Button("结算"))
        {
            try { result = $"应付 {price(3000, quantity) / 100m:0.00} 元"; }
            catch (CsayHotExecutionException error) { result = error.Message; }
        }
        GUI.enabled = enabledBefore;
        GUILayout.EndHorizontal();
        GUILayout.Label(rules.IsReady ? result : "等待模块。可指定默认规则，或启动 Csay 监听。");
        if (rules.ModulePath != null) GUILayout.TextField(rules.ModulePath);
        if (rules.LastError != null) GUILayout.Label(rules.LastError);
        GUILayout.EndArea();
    }
}
