using UnityEngine;

namespace Csay.Unity
{
    [AddComponentMenu("")]
    public sealed class CsayAttachedBehaviour : CsayHotBehaviour
    {
        // 活跃对象在 AddComponent 返回前就会收到 Awake，未激活对象则在首次激活时收到。
        private bool awake;

        protected override void Awake()
        {
            awake = true;
            if (ModulePath != null) ActivateModule();
        }

        internal void Attach(CsayComponentModule module, CsayComponentModule.Image image)
        {
            BindModule(module);
            if (awake) ActivateModule(image);
            else image.Dispose();
        }
    }
}
