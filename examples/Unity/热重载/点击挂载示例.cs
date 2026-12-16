using System;
using Csay.Unity;
using UnityEngine;

public sealed class 点击挂载示例 : MonoBehaviour
{
    [SerializeField] private TextAsset 脚本源码 = null;
    private CsayComponentModule 模块;
    private MonoBehaviour 最近的组件;
    private bool 编译中;
    private int 数量;

    // 关联到 uGUI 按钮的 On Click，也可以从其他组件调用。
    public async void 创建方块()
    {
        if (编译中) return;
        编译中 = true;
        GameObject 方块 = null;
        try
        {
            if (模块 == null)
            {
                if (脚本源码 == null) throw new InvalidOperationException("请指定自动旋转.txt。");
                模块 = await CsayComponentModule.CompileAsync("自动旋转.csay", 脚本源码.text);
            }
            if (this == null) return;
            方块 = GameObject.CreatePrimitive(PrimitiveType.Cube);
            方块.transform.position = transform.position + Vector3.right * (数量 * 1.5f);
            var 组件 = await 方块.AddCsay(模块).WaitForCsayAsync();
            if (this == null) { Destroy(方块); return; }
            最近的组件 = 组件;
            数量++;
        }
        catch (Exception error)
        {
            if (方块 != null) Destroy(方块);
            Debug.LogException(error, this);
        }
        finally { 编译中 = false; }
    }

    // 多行输入框结束编辑时传入完整源码。保留其他方块的版本。
    public async void 更新最后一个方块(string 新源码)
    {
        最近的组件 = 最近的组件.CurrentCsay();
        if (编译中 || 最近的组件 == null) return;
        编译中 = true;
        try
        {
            var 新版 = await CsayComponentModule.CompileAsync("自动旋转.csay", 新源码);
            if (this == null || 最近的组件 == null) return;
            最近的组件 = await 最近的组件.ReloadCsay(新版).WaitForCsayAsync();
            模块 = 新版;
        }
        catch (Exception error) { Debug.LogException(error, this); }
        finally { 编译中 = false; }
    }
}
