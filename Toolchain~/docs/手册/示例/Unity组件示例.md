# Unity 组件示例

两个组件都在 `examples/Unity/`。先用 Csay 0.4.0 完成[工程接入](../39.4-Unity接入与升级.md)，再把需要的 `.csay` 文件复制到 Unity 工程的 `Assets` 下，等待脚本导入。

## 触发区计数

`触发区计数.csay` 使用 `触发进入(碰撞体)`，生成 Unity 的 `OnTriggerEnter(Collider)` 回调。进入次数保存在触发区组件上。

1. 新建一个 **Cube**，把位置设为 `(0, 0, 0)`，在 **Box Collider** 上勾选 **Is Trigger**。把 `触发区计数.csay` 从 Project 拖到 Cube 上。
2. 新建一个 **Sphere**，把位置设为 `(0, 3, 0)`，保留 **Sphere Collider**，添加 **Rigidbody**，保持 **Use Gravity** 开启。
3. 点击 **Play**。球下落进入 Cube 时，Console 应显示 `进入触发区，累计 1 次`。
4. 退出 Play，复制这个 Sphere，把副本的位置设为 `(0, 5, 0)`。再次点击 **Play**，两个球先后进入区域时，计数应从 `1` 增加到 `2`。

碰撞、触发和其他生命周期回调见 [Unity 组件与碰撞](../39.2-Unity组件与碰撞.md)。

## 按钮计数

`按钮计数.csay` 通过公开字段接收按钮引用，在 `启动()` 中绑定点击回调。字段留空时，组件会提示指定按钮。

1. 在场景中创建一个 uGUI **Button**，确认 Hierarchy 中有 **Canvas** 和已启用的 **EventSystem**。
2. 把 `按钮计数.csay` 从 Project 拖到 Hierarchy 的按钮对象上，再把按钮对象拖进 Inspector 中「按钮计数」组件的「按钮控件」字段。
3. 点击 **Play**，在 Game 视图里点击按钮两次。Console 应依次显示 `点击次数：1` 和 `点击次数：2`。

更多界面控件和事件见 [Unity 界面与事件](../39.9-Unity界面与事件.md)。
