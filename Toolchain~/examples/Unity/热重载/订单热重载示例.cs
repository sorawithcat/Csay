using Csay.Unity;
using UnityEngine;

[RequireComponent(typeof(CsayHotScript))]
public sealed class 订单热重载示例 : MonoBehaviour
{
    private CsayHotScript rules;
    private int quantity = 3;
    private string result = "点击结算";

    private void Awake()
    {
        rules = GetComponent<CsayHotScript>();
        rules.Require("应付金额", CsayHotType.Int, CsayHotType.Int, CsayHotType.Int);
    }

    private void OnGUI()
    {
        GUILayout.BeginArea(new Rect(20, 20, Mathf.Min(680, Screen.width - 40), Screen.height - 40));
        GUILayout.Label($"购物车有 {quantity} 件商品，每件 30 元");
        GUILayout.BeginHorizontal();
        if (GUILayout.Button("少一件") && quantity > 0) quantity--;
        if (GUILayout.Button("多一件")) quantity++;
        GUI.enabled = rules.IsReady;
        if (GUILayout.Button("结算"))
        {
            if (rules.TryInvoke("应付金额", out var value, out var error, 3000, quantity))
                result = $"应付 {(int)value / 100m:0.00} 元";
            else result = error;
        }
        GUI.enabled = true;
        GUILayout.EndHorizontal();
        GUILayout.Label(rules.IsReady ? result : "等待模块。可指定默认规则，或启动 Csay 监听。");
        if (rules.ModulePath != null) GUILayout.TextField(rules.ModulePath);
        if (rules.LastError != null) GUILayout.Label(rules.LastError);
        GUILayout.EndArea();
    }
}
