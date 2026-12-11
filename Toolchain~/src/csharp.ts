// Csay → C# 代码生成器（0.3.0 基础子集）。
// 只生成语义检查已经通过的程序；遇到尚未覆盖的构造时明确报错，不生成半截代码。

import { UNITY_PRELUDE_FUNCS, UNITY_PRELUDE_TYPES } from './unity-prelude.ts'
import type { ProjectUnityAliases, UnityAliasMember } from './unity-aliases.ts'
import { UNITY_JSON } from './unity-json.ts'
import { builtinCallable, callableTypeError } from './callable-types.ts'
import type {
  CompilationUnit, Decl, Expr, Member, Modifier, Param, Stmt, TypeRef,
} from './ast.ts'
import { dirname, posix, relative } from 'node:path'

export class CSharpUnsupported extends Error {}

const HIGH_SURROGATE = /[\uD800-\uDBFF]/

// C# 的标识符扫描按 UTF-16 字符处理。λ 属于 C# 标识符字符，Csay 源码的名称里不会出现它。
export function csharpIdentifier(name: string): string {
  if (!HIGH_SURROGATE.test(name)) return name
  return name.replace(/[\u{10000}-\u{10ffff}]/gu, ch => `λ${ch.codePointAt(0)!.toString(16)}λ`)
}

function mapChangedItems<T>(items: T[], mapper: (item: T) => T): T[] {
  let copy: T[] | undefined
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    const mapped = mapper(item)
    if (mapped !== item) {
      copy ??= items.slice()
      copy[i] = mapped
    }
  }
  return copy ?? items
}

function mapCSharpIdentifiers(node: unknown): unknown {
  if (node === null || typeof node !== 'object') return node
  if (Array.isArray(node)) return mapChangedItems(node, mapCSharpIdentifiers)
  let copy: Record<string, unknown> | undefined
  const source = node as Record<string, unknown>
  for (const key of Object.keys(source)) {
    const value = source[key]
    let mapped = value
    if ((key === 'name' || key === 'retType') && typeof value === 'string') mapped = csharpIdentifier(value)
    else if (key === 'typeParams' && Array.isArray(value)) {
      mapped = mapChangedItems(value, csharpIdentifier)
    } else if (key === 'typeConstraints' && value && typeof value === 'object') {
      const entries = Object.entries(value).map(([name, type]) => [csharpIdentifier(name), mapCSharpIdentifiers(type)] as const)
      if (entries.some(([name, type]) => (value as Record<string, unknown>)[name] !== type)) mapped = Object.fromEntries(entries)
    } else mapped = mapCSharpIdentifiers(value)
    if (mapped !== value) {
      copy ??= { ...source }
      copy[key] = mapped
    }
  }
  return copy ?? node
}

type ClassLike = Extract<Decl, { kind: 'class' | 'struct' | 'interface' }>

const PRIM: Record<string, string> = {
  '字节': 'byte', '有符号字节': 'sbyte',
  '短整数': 'short', '无符号短整数': 'ushort',
  '整数': 'int', '无符号整数': 'uint',
  '长整数': 'long', '无符号长整数': 'ulong',
  '浮点数': 'float', '长小数': 'double', '十进制': 'Csay十进制',
  '文本': 'string', '字符': 'char', '真假': 'bool', '无': 'void',
}

const ASSIGN_CASTS = new Set(['byte', 'sbyte', 'short', 'ushort', 'uint', 'ulong', 'char', 'float'])

const ERRORS: Record<string, string> = {
  '异常': 'Exception', '参数异常': 'ArgumentException',
  '状态异常': 'InvalidOperationException', '文件异常': 'IOException',
  '越界异常': 'IndexOutOfRangeException', '格式异常': 'FormatException',
}

const CONTAINERS: Record<string, string> = {
  '列表': 'List', '集合': 'List', '队列': 'List', '栈': 'List', '表': 'Dictionary', '字典': 'Dictionary',
}

const BINARY: Record<string, string> = {
  '&&': '&&', '||': '||', '与': '&&', '或': '||',
  '==': '==', '!=': '!=', '<': '<', '<=': '<=', '>': '>', '>=': '>=',
  '+': '+', '-': '-', '*': '*', '/': '/', '%': '%', '^': '^', '??': '??',
}

const UNARY: Record<string, string> = {
  '!': '!', '非': '!', '-': '-', '+': '+', '~': '~',
}

const UNITY_LIFECYCLE: Record<string, string> = {
  '唤醒': 'Awake', '启动': 'Start', '启用': 'OnEnable', '禁用': 'OnDisable',
  '更新': 'Update', '固定更新': 'FixedUpdate', '晚更新': 'LateUpdate',
  '销毁': 'OnDestroy', '重置': 'Reset',
  '碰撞进入': 'OnCollisionEnter', '碰撞停留': 'OnCollisionStay', '碰撞离开': 'OnCollisionExit',
  '触发进入': 'OnTriggerEnter', '触发停留': 'OnTriggerStay', '触发离开': 'OnTriggerExit',
  '碰撞进入2D': 'OnCollisionEnter2D', '碰撞停留2D': 'OnCollisionStay2D', '碰撞离开2D': 'OnCollisionExit2D',
  '触发进入2D': 'OnTriggerEnter2D', '触发停留2D': 'OnTriggerStay2D', '触发离开2D': 'OnTriggerExit2D',
}

const UNITY_COLLISION_LIFECYCLE = new Set([
  '碰撞进入', '碰撞停留', '碰撞离开', '触发进入', '触发停留', '触发离开',
  '碰撞进入2D', '碰撞停留2D', '碰撞离开2D', '触发进入2D', '触发停留2D', '触发离开2D',
])

const UNITY_TYPES: Record<string, string> = {
  '游戏对象': 'GameObject', '变换': 'Transform', '向量3': 'Vector3', '向量2': 'Vector2', '向量4': 'Vector4',
  '矩形': 'Rect', '分辨率': 'Resolution',
  '刚体2D': 'Rigidbody2D', '碰撞体2D': 'Collider2D', '盒碰撞体2D': 'BoxCollider2D', '圆碰撞体2D': 'CircleCollider2D', '边碰撞体2D': 'EdgeCollider2D', '胶囊碰撞体2D': 'CapsuleCollider2D', '多边形碰撞体2D': 'PolygonCollider2D', '复合碰撞体2D': 'CompositeCollider2D', '效应器2D': 'Effector2D', '平台效应器2D': 'PlatformEffector2D', '区域效应器2D': 'AreaEffector2D', '点效应器2D': 'PointEffector2D', '浮力效应器2D': 'BuoyancyEffector2D', '表面效应器2D': 'SurfaceEffector2D', '效应器力模式2D': 'EffectorForceMode2D', '效应器选择2D': 'EffectorSelection2D', '胶囊方向2D': 'CapsuleDirection2D', '复合几何类型': 'CompositeCollider2D.GeometryType', '复合生成类型': 'CompositeCollider2D.GenerationType', '刚体插值2D': 'RigidbodyInterpolation2D', '碰撞检测2D': 'CollisionDetectionMode2D', '碰撞2D': 'Collision2D',
  '刚体': 'Rigidbody', '恒定力': 'ConstantForce', '关节体': 'UnityEngine.ArticulationBody', '细节层次组': 'LODGroup', '关节类型': 'UnityEngine.ArticulationJointType', '碰撞体': 'Collider', '轮碰撞体': 'WheelCollider', '关节': 'Joint', '铰链关节': 'HingeJoint', '弹簧关节': 'SpringJoint', '固定关节': 'FixedJoint', '角色关节': 'CharacterJoint', '可配置关节': 'ConfigurableJoint', '关节2D': 'Joint2D', '距离关节2D': 'DistanceJoint2D', '弹簧关节2D': 'SpringJoint2D', '铰链关节2D': 'HingeJoint2D', '滑动关节2D': 'SliderJoint2D', '车轮关节2D': 'WheelJoint2D', '固定关节2D': 'FixedJoint2D', '盒碰撞体': 'BoxCollider', '球碰撞体': 'SphereCollider', '胶囊碰撞体': 'CapsuleCollider', '碰撞': 'Collision', '渲染器': 'Renderer', '相机': 'Camera',
  '物理材质': 'CsayPhysicsMaterial',
  '物理材质2D': 'PhysicsMaterial2D', '摩擦组合': 'CsayPhysicsMaterialCombine',
  '动画器': 'Animator', '动画曲线': 'AnimationCurve', '音源': 'AudioSource', '地形': 'Terrain', '地形数据': 'TerrainData', '地形碰撞体': 'TerrainCollider', '风区': 'WindZone', '天空盒': 'Skybox', '场景加载': 'AsyncOperation', '四元数': 'Quaternion', '角色控制器': 'CharacterController', '碰撞标志': 'UnityEngine.CollisionFlags', '导航代理': 'UnityEngine.AI.NavMeshAgent', '导航障碍': 'UnityEngine.AI.NavMeshObstacle', '避障类型': 'UnityEngine.AI.ObstacleAvoidanceType', '导航障碍形状': 'UnityEngine.AI.NavMeshObstacleShape', '音频片段': 'AudioClip', '字体': 'Font',
  '灯光': 'Light', '画布组': 'CanvasGroup', '矩形变换': 'RectTransform', '光斑': 'Flare',
  '精灵': 'Sprite', '精灵渲染器': 'SpriteRenderer', '粒子系统': 'ParticleSystem', '线段渲染器': 'LineRenderer', '轨迹渲染器': 'TrailRenderer', '材质': 'Material', '材质属性块': 'MaterialPropertyBlock', '着色器': 'Shader', '资源包': 'UnityEngine.AssetBundle', '纹理': 'Texture', '纹理2D': 'Texture2D', '渲染纹理': 'RenderTexture', '渲染纹理格式': 'UnityEngine.RenderTextureFormat', '网格': 'Mesh', '网格过滤器': 'MeshFilter', '网格渲染器': 'MeshRenderer', '蒙皮网格渲染器': 'SkinnedMeshRenderer', '布料': 'UnityEngine.Cloth', '包围盒': 'Bounds', '网格碰撞体': 'MeshCollider',
  '格网': 'UnityEngine.Grid', '瓦片地图': 'UnityEngine.Tilemaps.Tilemap', '瓦片地图渲染器': 'UnityEngine.Tilemaps.TilemapRenderer', '瓦片地图碰撞体': 'UnityEngine.Tilemaps.TilemapCollider2D', '瓦片': 'UnityEngine.Tilemaps.TileBase', '向量3整数': 'Vector3Int',
  '视频片段': 'UnityEngine.Video.VideoClip', '视频播放器': 'UnityEngine.Video.VideoPlayer',
  '排序组': 'UnityEngine.Rendering.SortingGroup', '精灵图集': 'UnityEngine.U2D.SpriteAtlas',
  '画布': 'Canvas', '布局元素': 'UnityEngine.UI.LayoutElement', '网格布局组': 'UnityEngine.UI.GridLayoutGroup',
  '垂直布局组': 'UnityEngine.UI.VerticalLayoutGroup', '水平布局组': 'UnityEngine.UI.HorizontalLayoutGroup',
  '内容尺寸适配器': 'UnityEngine.UI.ContentSizeFitter',
  '画布缩放器': 'UnityEngine.UI.CanvasScaler',
  '文本组件': 'UnityEngine.UI.Text', '文本网格': 'TextMesh', '按钮': 'UnityEngine.UI.Button',
  '遮罩': 'UnityEngine.UI.Mask', '矩形遮罩': 'UnityEngine.UI.RectMask2D',
  '文本对齐': 'TextAnchor', '文本网格对齐': 'TextAlignment', '字体样式': 'FontStyle',
  '系统语言': 'SystemLanguage', '设备类型': 'DeviceType',
  '电池状态': 'BatteryStatus', '网络可达性': 'NetworkReachability', '各向异性过滤': 'AnisotropicFiltering',
  '水平溢出': 'HorizontalWrapMode', '垂直溢出': 'VerticalWrapMode',
  '渲染模式': 'RenderMode', '图像类型': 'UnityEngine.UI.Image.Type', '图像填充方法': 'UnityEngine.UI.Image.FillMethod', '滚动类型': 'UnityEngine.UI.ScrollRect.MovementType',
  '线段纹理模式': 'LineTextureMode', '线段对齐': 'LineAlignment',
  '内容适配': 'UnityEngine.UI.ContentSizeFitter.FitMode',
  '滑动方向': 'UnityEngine.UI.Slider.Direction',
  '滚动条方向': 'UnityEngine.UI.Scrollbar.Direction',
  '网格起始角': 'UnityEngine.UI.GridLayoutGroup.Corner',
  '网格起始轴': 'UnityEngine.UI.GridLayoutGroup.Axis',
  '网格约束': 'UnityEngine.UI.GridLayoutGroup.Constraint',
  '选择过渡': 'UnityEngine.UI.Selectable.Transition',
  '开关过渡': 'UnityEngine.UI.Toggle.ToggleTransition',
  '导航模式': 'UnityEngine.UI.Navigation.Mode',
  '画布缩放模式': 'UnityEngine.UI.CanvasScaler.ScaleMode',
  '屏幕匹配模式': 'UnityEngine.UI.CanvasScaler.ScreenMatchMode',
  '阴影投射': 'UnityEngine.Rendering.ShadowCastingMode',
  '光照探针': 'UnityEngine.Rendering.LightProbeUsage',
  '反射探针': 'ReflectionProbe', '画布渲染器': 'CanvasRenderer', '反射探针用法': 'UnityEngine.Rendering.ReflectionProbeUsage',
  '纹理过滤': 'FilterMode',
  '纹理环绕': 'TextureWrapMode',
  '粒子形状': 'UnityEngine.ParticleSystemShapeType',
  '粒子模拟空间': 'UnityEngine.ParticleSystemSimulationSpace',
  '粒子缩放模式': 'UnityEngine.ParticleSystemScalingMode',
  '粒子停止动作': 'UnityEngine.ParticleSystemStopAction',
  '粒子剔除模式': 'UnityEngine.ParticleSystemCullingMode',
  '内边距': 'UnityEngine.RectOffset',
  '音频混合器': 'UnityEngine.Audio.AudioMixer', '音频快照': 'UnityEngine.Audio.AudioMixerSnapshot', '音频混合器组': 'UnityEngine.Audio.AudioMixerGroup',
  '颜色': 'Color', '渐变': 'Gradient', '图像': 'UnityEngine.UI.Image', '原始图像': 'UnityEngine.UI.RawImage', '阴影': 'UnityEngine.UI.Shadow', '轮廓': 'UnityEngine.UI.Outline', '射线': 'Ray', '射线命中': 'RaycastHit', '射线命中2D': 'RaycastHit2D',
  '滑动条': 'UnityEngine.UI.Slider', '输入框': 'UnityEngine.UI.InputField',
  '开关': 'UnityEngine.UI.Toggle', '下拉框': 'UnityEngine.UI.Dropdown', '滚动条': 'UnityEngine.UI.Scrollbar',
  '开关组': 'UnityEngine.UI.ToggleGroup',
  '滚动视图': 'UnityEngine.UI.ScrollRect',
  '宽高比适配器': 'UnityEngine.UI.AspectRatioFitter',
  '图形射线投射器': 'UnityEngine.UI.GraphicRaycaster',
  '事件系统': 'UnityEngine.EventSystems.EventSystem',
  '点击事件': 'UnityEngine.Events.UnityAction',
  '浮点事件': 'UnityEngine.Events.UnityAction<float>', '真假事件': 'UnityEngine.Events.UnityAction<bool>',
  '整数事件': 'UnityEngine.Events.UnityAction<int>', '文本事件': 'UnityEngine.Events.UnityAction<string>',
}

const UNITY_ENUM_MEMBERS: Record<string, [string, Record<string, string>]> = {
  '文本对齐': ['TextAnchor', {
    '左上': 'UpperLeft', '上': 'UpperCenter', '右上': 'UpperRight',
    '左': 'MiddleLeft', '中': 'MiddleCenter', '右': 'MiddleRight',
    '左下': 'LowerLeft', '下': 'LowerCenter', '右下': 'LowerRight',
  }],
  '文本网格对齐': ['TextAlignment', {
    '左': 'Left', '中': 'Center', '右': 'Right',
  }],
  '字体样式': ['FontStyle', {
    '常规': 'Normal', '粗体': 'Bold', '斜体': 'Italic', '粗斜体': 'BoldAndItalic',
  }],
  '水平溢出': ['HorizontalWrapMode', {
    '换行': 'Wrap', '溢出': 'Overflow',
  }],
  '垂直溢出': ['VerticalWrapMode', {
    '截断': 'Truncate', '溢出': 'Overflow',
  }],
  '渲染模式': ['RenderMode', {
    '屏幕覆盖': 'ScreenSpaceOverlay', '屏幕相机': 'ScreenSpaceCamera', '世界空间': 'WorldSpace',
  }],
  '图像类型': ['UnityEngine.UI.Image.Type', {
    '简单': 'Simple', '切片': 'Sliced', '平铺': 'Tiled', '填充': 'Filled',
  }],
  '图像填充方法': ['UnityEngine.UI.Image.FillMethod', {
    '水平': 'Horizontal', '垂直': 'Vertical', '径向90': 'Radial90', '径向180': 'Radial180', '径向360': 'Radial360',
  }],
  '精灵绘制': ['SpriteDrawMode', {
    '简单': 'Simple', '切片': 'Sliced', '平铺': 'Tiled',
  }],
  '精灵遮罩': ['SpriteMaskInteraction', {
    '无遮罩交互': 'None', '仅遮罩内': 'VisibleInsideMask', '仅遮罩外': 'VisibleOutsideMask',
  }],
  '滚动类型': ['UnityEngine.UI.ScrollRect.MovementType', {
    '不受限': 'Unrestricted', '弹性': 'Elastic', '限制': 'Clamped',
  }],
  '宽高比模式': ['UnityEngine.UI.AspectRatioFitter.AspectMode', {
    '不调整': 'None', '宽度控制高度': 'WidthControlsHeight', '高度控制宽度': 'HeightControlsWidth',
    '适应父级': 'FitInParent', '包围父级': 'EnvelopeParent',
  }],
  '音频滚降': ['AudioRolloffMode', {
    '对数': 'Logarithmic', '线性': 'Linear', '自定义': 'Custom',
  }],
  '阻挡对象': ['UnityEngine.UI.GraphicRaycaster.BlockingObjects', {
    '不阻挡': 'None', '二维': 'TwoD', '三维': 'ThreeD', '全部': 'All',
  }],
  '内容适配': ['UnityEngine.UI.ContentSizeFitter.FitMode', {
    '不适配': 'Unconstrained', '最小尺寸': 'MinSize', '首选尺寸': 'PreferredSize',
  }],
  '蒙皮质量': ['UnityEngine.SkinQuality', { '一骨': 'Bone1', '二骨': 'Bone2', '四骨': 'Bone4' }],
  '音频混合器更新模式': ['UnityEngine.Audio.AudioMixerUpdateMode', { '正常': 'Normal', '不缩放': 'Unscaled' }],
  '物理模拟模式': ['UnityEngine.SimulationMode', { '固定更新': 'FixedUpdate', '更新': 'Update', '脚本': 'Script' }],
  '关节类型': ['UnityEngine.ArticulationJointType', { '固定': 'Fixed', '移动': 'Prismatic', '旋转': 'Revolute', '球': 'Spherical' }],
  '细节层次淡化模式': ['UnityEngine.LODFadeMode', { '无淡化': 'None', '交叉淡化': 'CrossFade', '速度树': 'SpeedTree' }],
  '碰撞标志': ['UnityEngine.CollisionFlags', { '无碰撞': 'None', '侧面': 'Sides', '上方': 'Above', '下方': 'Below' }],
  '网格起始角': ['UnityEngine.UI.GridLayoutGroup.Corner', {
    '左上': 'UpperLeft', '右上': 'UpperRight', '左下': 'LowerLeft', '右下': 'LowerRight',
  }],
  '网格起始轴': ['UnityEngine.UI.GridLayoutGroup.Axis', {
    '水平': 'Horizontal', '垂直': 'Vertical',
  }],
  '网格约束': ['UnityEngine.UI.GridLayoutGroup.Constraint', {
    '灵活': 'Flexible', '按起始轴': 'StartAxis', '固定列数': 'FixedColumnCount', '固定行数': 'FixedRowCount',
  }],
  '选择过渡': ['UnityEngine.UI.Selectable.Transition', {
    '无过渡': 'None', '颜色色调': 'ColorTint', '精灵切换': 'SpriteSwap', '动画过渡': 'Animation',
  }],
  '开关过渡': ['UnityEngine.UI.Toggle.ToggleTransition', {
    '淡入': 'Fade', '无过渡': 'None',
  }],
  '效应器力模式2D': ['UnityEngine.EffectorForceMode2D', {
    '恒定': 'Constant', '反线性': 'InverseLinear', '反平方': 'InverseSquared',
  }],
  '效应器选择2D': ['UnityEngine.EffectorSelection2D', {
    '刚体': 'Rigidbody', '碰撞体': 'Collider',
  }],
  '导航模式': ['UnityEngine.UI.Navigation.Mode', {
    '无导航': 'None', '自动': 'Automatic', '水平': 'Horizontal', '垂直': 'Vertical', '显式': 'Explicit',
  }],
  '画布缩放模式': ['UnityEngine.UI.CanvasScaler.ScaleMode', {
    '恒定像素': 'ConstantPixelSize', '随屏幕缩放': 'ScaleWithScreenSize', '恒定物理大小': 'ConstantPhysicalSize',
  }],
  '屏幕匹配模式': ['UnityEngine.UI.CanvasScaler.ScreenMatchMode', {
    '匹配宽高': 'MatchWidthOrHeight', '匹配高度': 'Expand', '匹配宽度': 'Shrink',
  }],
  '反射探针刷新模式': ['UnityEngine.Rendering.ReflectionProbe.RefreshMode', { '自动': 'Automatic', '按需': 'ViaScripting', '每帧': 'EveryFrame' }],
  '反射探针模式': ['UnityEngine.Rendering.ReflectionProbeMode', { '烘焙': 'Baked', '实时': 'Realtime', '自定义': 'Custom' }],
  '反射探针清除': ['UnityEngine.Rendering.ReflectionProbeClearFlags', { '天空盒': 'Skybox', '纯色': 'SolidColor', '不清除': 'Nothing' }],
  '反射探针时间切片': ['UnityEngine.Rendering.ReflectionProbeTimeSlicingMode', { '全部面一次': 'AllFacesAtOnce', '单面': 'IndividualFaces', '不切片': 'NoTimeSlicing' }],
  '阴影投射': ['UnityEngine.Rendering.ShadowCastingMode', {
    '关': 'Off', '开': 'On', '双面': 'TwoSided', '仅阴影': 'ShadowsOnly',
  }],
  '光照探针': ['UnityEngine.Rendering.LightProbeUsage', {
    '关': 'Off', '混合探针': 'BlendProxies', '使用代理体积': 'UseProxyVolume', '自定义': 'CustomProvided',
  }],
  '关节运动': ['ConfigurableJointMotion', {
    '自由': 'Free', '锁定': 'Locked', '受限': 'Limited',
  }],
  '旋转驱动模式': ['RotationDriveMode', {
    'XY与Z': 'XYAndZ', '球面插值': 'Slerp',
  }],
  '反射探针用法': ['UnityEngine.Rendering.ReflectionProbeUsage', {
    '关': 'Off', '混合探针': 'BlendProxies', '简单': 'Simple', '混合探针和天空盒': 'BlendProxiesAndSkybox',
  }],
  '纹理过滤': ['FilterMode', {
    '点': 'Point', '双线性': 'Bilinear', '三线性': 'Trilinear',
  }],
  '纹理环绕': ['TextureWrapMode', {
    '重复': 'Repeat', '钳制': 'Clamp', '镜像': 'Mirror', '镜像一次': 'MirrorOnce',
  }],
  '渲染纹理格式': ['UnityEngine.RenderTextureFormat', {
    '颜色': 'ARGB32', '高精度颜色': 'ARGBHalf', '深度': 'Depth', '阴影': 'ShadowMap',
  }],
  '粒子形状': ['UnityEngine.ParticleSystemShapeType', {
    '球': 'Sphere', '锥': 'Cone', '盒': 'Box', '圆': 'Circle',
  }],
  '粒子模拟空间': ['UnityEngine.ParticleSystemSimulationSpace', {
    '本地': 'Local', '世界': 'World', '自定义': 'Custom',
  }],
  '粒子缩放模式': ['UnityEngine.ParticleSystemScalingMode', {
    '层级': 'Hierarchy', '局部': 'Local', '形状': 'Shape',
  }],
  '粒子停止动作': ['UnityEngine.ParticleSystemStopAction', {
    '不处理': 'None', '禁用': 'Disable', '销毁': 'Destroy', '回调': 'Callback',
  }],
  '粒子剔除模式': ['UnityEngine.ParticleSystemCullingMode', {
    '自动': 'Automatic', '暂停并追赶': 'PauseAndCatchup', '暂停': 'Pause', '始终模拟': 'AlwaysSimulate',
  }],
  '全屏模式': ['FullScreenMode', {
    '独占全屏': 'ExclusiveFullScreen', '全屏窗口': 'FullScreenWindow',
    '最大化窗口': 'MaximizedWindow', '窗口化': 'Windowed',
  }],
  '运行时平台': ['RuntimePlatform', {
    '窗口播放器': 'WindowsPlayer', '窗口编辑器': 'WindowsEditor', '安卓': 'Android',
    '苹果': 'IPhonePlayer', '苹果编辑器': 'OSXEditor', 'Linux播放器': 'LinuxPlayer',
    'WebGL': 'WebGLPlayer', '其他': 'Other',
  }],
  '光标模式': ['CursorMode', {
    '自动': 'Auto', '强制软件': 'ForceSoftware',
  }],
  '鼠标锁定模式': ['CursorLockMode', {
    '不锁定': 'None', '锁定': 'Locked', '限制': 'Confined',
  }],
  '系统语言': ['SystemLanguage', {
    '中文简体': 'ChineseSimplified', '中文繁体': 'ChineseTraditional', '英语': 'English',
    '日语': 'Japanese', '韩语': 'Korean', '法语': 'French', '德语': 'German',
    '西班牙语': 'Spanish', '俄语': 'Russian', '葡萄牙语': 'Portuguese',
    '意大利语': 'Italian', '阿拉伯语': 'Arabic', '未知': 'Unknown',
  }],
  '设备类型': ['DeviceType', {
    '未知': 'Unknown', '手持': 'Handheld', '控制台': 'Console', '桌面': 'Desktop',
  }],
  '电池状态': ['BatteryStatus', {
    '未知': 'Unknown', '充电中': 'Charging', '放电中': 'Discharging',
    '未充电': 'NotCharging', '已充满': 'Full',
  }],
  '网络可达性': ['NetworkReachability', {
    '不可达': 'NotReachable', '局域网': 'ReachableViaLocalAreaNetwork',
    '运营商数据': 'ReachableViaCarrierDataNetwork',
  }],
  '各向异性过滤': ['AnisotropicFiltering', {
    '禁用': 'Disable', '启用': 'Enable', '强制启用': 'ForceEnable',
  }],
  '皮肤权重': ['SkinWeights', {
    '一骨': 'OneBone', '二骨': 'TwoBones', '四骨': 'FourBones', '无限制': 'Unlimited',
  }],
  '雾模式': ['FogMode', {
    '线性': 'Linear', '指数': 'Exponential', '指数平方': 'ExponentialSquared',
  }],
  '触摸阶段': ['TouchPhase', {
    '开始': 'Began', '移动': 'Moved', '静止': 'Stationary', '结束': 'Ended', '取消': 'Canceled',
  }],
  '滑动方向': ['UnityEngine.UI.Slider.Direction', {
    '从左到右': 'LeftToRight', '从右到左': 'RightToLeft', '从下到上': 'BottomToTop', '从上到下': 'TopToBottom',
  }],
  '滚动条方向': ['UnityEngine.UI.Scrollbar.Direction', {
    '从左到右': 'LeftToRight', '从右到左': 'RightToLeft', '从下到上': 'BottomToTop', '从上到下': 'TopToBottom',
  }],
  '相机清除': ['CameraClearFlags', {
    '天空盒': 'Skybox', '纯色': 'SolidColor', '深度': 'Depth', '无清除': 'Nothing',
  }],
  '相机类型': ['UnityEngine.CameraType', {
    '游戏': 'Game', '场景视图': 'SceneView', '预览': 'Preview', 'VR': 'VR', '反射': 'Reflection',
  }],
  '深度纹理模式': ['DepthTextureMode', {
    '关闭': 'None', '深度': 'Depth', '深度法线': 'DepthNormals', '运动矢量': 'MotionVectors', '深度和运动矢量': 'DepthAndMotionVectors',
  }],
  '渐变模式': ['UnityEngine.GradientMode', { '混合': 'Blend', '固定': 'Fixed' }],
  '风模式': ['UnityEngine.WindZoneMode', { '球': 'Spherical', '定向': 'Directional' }],
  '环境光模式': ['UnityEngine.Rendering.AmbientMode', { '天空盒': 'Skybox', '三色': 'Trilight', '纯色': 'Flat', '自定义': 'Custom' }],
  '挡板适配': ['UnityEngine.Camera.GateFitMode', {
    '垂直': 'Vertical', '水平': 'Horizontal', '填充': 'Fill', '过扫描': 'Overscan', '不调整': 'None',
  }],
  '线段纹理模式': ['LineTextureMode', {
    '拉伸': 'Stretch', '平铺': 'Tile', '按段分布': 'DistributePerSegment',
  }],
  '线段对齐': ['LineAlignment', {
    '视图': 'View', '局部': 'Local', '变换Z': 'TransformZ',
  }],
  '力模式': ['ForceMode', {
    '力': 'Force', '加速度': 'Acceleration', '冲量': 'Impulse', '速度变化': 'VelocityChange',
  }],
  '力模式2D': ['ForceMode2D', {
    '力': 'Force', '冲量': 'Impulse',
  }],
  '屏幕方向': ['ScreenOrientation', {
    '未知': 'Unknown', '竖屏': 'Portrait', '竖屏倒置': 'PortraitUpsideDown',
    '横屏左': 'LandscapeLeft', '横屏右': 'LandscapeRight',
    '自动旋转': 'AutoRotation', '自动竖屏': 'AutoPortrait', '自动横屏': 'AutoLandscape',
  }],
  '刚体插值': ['RigidbodyInterpolation', {
    '不插值': 'None', '插值': 'Interpolate', '外推': 'Extrapolate',
  }],
  '碰撞检测': ['CollisionDetectionMode', {
    '离散': 'Discrete', '连续': 'Continuous', '连续动态': 'ContinuousDynamic', '连续推测': 'ContinuousSpeculative',
  }],
  '刚体约束': ['RigidbodyConstraints', {
    '无约束': 'None', '冻结位置X': 'FreezePositionX', '冻结位置Y': 'FreezePositionY', '冻结位置Z': 'FreezePositionZ',
    '冻结全部位置': 'FreezePosition', '冻结旋转X': 'FreezeRotationX', '冻结旋转Y': 'FreezeRotationY',
    '冻结旋转Z': 'FreezeRotationZ', '冻结全部旋转': 'FreezeRotation', '全部': 'Everything',
  }],
  '刚体约束2D': ['RigidbodyConstraints2D', {
    '无约束2D': 'None', '冻结位置X2D': 'FreezePositionX', '冻结位置Y2D': 'FreezePositionY',
    '冻结旋转2D': 'FreezeRotation', '全部2D': 'Everything',
  }],
  '灯光类型': ['LightType', {
    '聚光': 'Spot', '方向': 'Directional', '点': 'Point', '区域光': 'Rectangle',
  }],
  '灯光阴影': ['LightShadows', {
    '无阴影': 'None', '硬': 'Hard', '软': 'Soft',
  }],
  '阴影分辨率': ['LightShadowResolution', {
    '从质量设置': 'FromQualitySettings', '低': 'Low', '中': 'Medium', '高': 'High', '很高': 'VeryHigh',
  }],
  '灯光渲染模式': ['LightRenderMode', {
    '自动': 'Auto', '强制像素': 'ForcePixel', '强制顶点': 'ForceVertex',
  }],
  '路径状态': ['UnityEngine.AI.NavMeshPathStatus', {
    '路径完整': 'PathComplete', '路径部分': 'PathPartial', '路径无效': 'PathInvalid',
  }],
  '避障类型': ['UnityEngine.AI.ObstacleAvoidanceType', {
    '无避障': 'NoObstacleAvoidance', '低质量': 'LowQualityObstacleAvoidance',
    '中等质量': 'MedQualityObstacleAvoidance', '高质量': 'GoodQualityObstacleAvoidance',
    '最高质量': 'HighQualityObstacleAvoidance',
  }],
  '导航障碍形状': ['UnityEngine.AI.NavMeshObstacleShape', {
    '胶囊': 'Capsule', '盒': 'Box',
  }],
  '摩擦组合': ['CsayPhysicsMaterialCombine', {
    '平均': 'Average', '最小': 'Minimum', '乘': 'Multiply', '最大': 'Maximum',
  }],
  '胶囊方向2D': ['UnityEngine.CapsuleDirection2D', {
    '垂直': 'Vertical', '水平': 'Horizontal',
  }],
  '复合几何类型': ['UnityEngine.CompositeCollider2D.GeometryType', {
    '轮廓': 'Outlines', '多边形': 'Polygons',
  }],
  '复合生成类型': ['UnityEngine.CompositeCollider2D.GenerationType', {
    '同步': 'Synchronous', '手动': 'Manual',
  }],
  '刚体插值2D': ['UnityEngine.RigidbodyInterpolation2D', {
    '不插值': 'None', '插值': 'Interpolate', '外推': 'Extrapolate',
  }],
  '碰撞检测2D': ['UnityEngine.CollisionDetectionMode2D', {
    '离散': 'Discrete', '连续': 'Continuous',
  }],
  '休眠模式2D': ['UnityEngine.RigidbodySleepMode2D', {
    '从不休眠2D': 'NeverSleep', '启动唤醒2D': 'StartAwake', '启动休眠2D': 'StartAsleep',
  }],
  '格网布局': ['UnityEngine.GridLayout.CellLayout', {
    '矩形': 'Rectangle', '六边形': 'Hexagon', '等距': 'Isometric',
  }],
  '格网透视': ['UnityEngine.GridLayout.CellSwizzle', {
    'XYZ': 'XYZ', 'XZY': 'XZY', 'YXZ': 'YXZ', 'YZX': 'YZX', 'ZXY': 'ZXY', 'ZYX': 'ZYX',
  }],
  '瓦片方向': ['UnityEngine.Tilemaps.Tilemap.Orientation', {
    'XY': 'XY', 'XYZ': 'XYZ', 'XZ': 'XZ', 'YX': 'YX', 'YZ': 'YZ', 'ZX': 'ZX', 'ZY': 'ZY', '自定义': 'Custom',
  }],
  '瓦片渲染模式': ['UnityEngine.Tilemaps.TilemapRenderer.Mode', {
    '区块': 'Chunk', '单个': 'Individual',
  }],
  '输入框内容类型': ['UnityEngine.UI.InputField.ContentType', {
    '标准': 'Standard', '自动纠正': 'Autocorrected', '整数数字': 'IntegerNumber',
    '小数数字': 'DecimalNumber', '字母数字': 'Alphanumeric', '密码': 'Password',
    '个人姓名': 'Name', '邮箱': 'EmailAddress',
  }],
  '输入框行类型': ['UnityEngine.UI.InputField.LineType', {
    '单行': 'SingleLine', '多行提交': 'MultiLineSubmit', '多行新行': 'MultiLineNewline',
  }],
  '动画更新': ['AnimatorUpdateMode', {
    '普通': 'Normal', '非缩放': 'UnscaledTime',
  }],
  '动画剔除': ['AnimatorCullingMode', {
    '始终': 'AlwaysAnimate', '仅可见': 'CullUpdateTransforms', '不更新': 'CullCompletely',
  }],
  '动画参数类型': ['AnimatorControllerParameterType', {
    '浮点型': 'Float', '整数型': 'Int', '真假型': 'Bool', '触发器': 'Trigger',
  }],
  'IK目标': ['AvatarIKGoal', {
    '左手': 'LeftHand', '右手': 'RightHand', '左脚': 'LeftFoot', '右脚': 'RightFoot',
  }],
  '循环模式': ['UnityEngine.WrapMode', {
    '默认值': 'Default', '一次': 'Once', '重复': 'Loop', '乒乓': 'PingPong', '钳制': 'ClampForever',
  }],
  '索引格式': ['UnityEngine.Rendering.IndexFormat', {
    '十六位': 'UInt16', '三十二位': 'UInt32',
  }],
}

export interface CSharpOptions {
  unity?: boolean
  /** 是否生成 Csay运行时、Csay十进制等共享运行时；默认生成 */
  runtime?: boolean
  /** 是否生成顶层语句入口；默认生成 */
  entry?: boolean
  /** 生成脚本文件时跳过这些声明（Unity 预置类型） */
  skipDecls?: Set<string>
  /** Unity 入口类名，默认 Csay入口 */
  entryName?: string
  /** Unity 工程内的 .csay 路径，用于将 C# 编译诊断映射回源码。 */
  sourcePath?: string
  /** Unity 工程中的程序集各自拥有一组顶层声明。 */
  unityGlobals?: string
  unityImports?: string[]
  unityUi?: boolean
  unityAliases?: ProjectUnityAliases['types']
  /** 生成供 Unity Player 加载的独立 .NET Standard 模块。 */
  hotEntry?: string
  hotComponent?: string
}

function isInterface(decl: Decl): boolean {
  return decl.kind === 'interface'
}

/** 命名空间只影响可见性，不影响生成的 C# 类型名。 */
function flatten(decls: Decl[], out: Decl[]): void {
  for (const d of decls) {
    if (d.kind === 'namespace') flatten(d.decls, out)
    else out.push(d)
  }
}

export class CSharpGen {
  private out: string[] = []
  private indent = 0
  private unit: CompilationUnit
  private decls: Decl[] = []
  private typeKind = new Map<string, string>()
  private typeName = new Map<string, string>()
  private genericTypes = new Set<string>()
  private constFields = new Map<string, Expr>()
  private memberTypes = new Map<string, TypeRef>()
  private localTypes = new Map<string, TypeRef>()
  private expressionTypes?: WeakMap<Expr, string | null>
  private captureAliases = new Map<string, string>()
  private captureSeq = 0
  private suppressCapture = false
  private unity: boolean
  private emitRuntimeCode: boolean
  private emitEntryCode: boolean
  private unityGlobals: string
  private unityImports: string[]
  private unityUi: boolean
  private unityAliases: ProjectUnityAliases['types'] | undefined
  private skipDecls: Set<string>
  private entryName: string
  private sourcePath: string | undefined
  private hotEntry: string | undefined
  private hotComponent: string | undefined
  private captured = false
  private fresh = 0
  private emittedLambdas = 0

  private funcParams = new Map<string, TypeRef[][]>()
  private genericFunctionReturns = new Map<string, TypeRef>()
  private unityFunctionNames = new Map<string, string>()
  private methodParams = new Map<string, Map<string, TypeRef[][]>>()
  private ctorDefaults = new Map<string, (Expr | null)[][]>()

  constructor(unit: CompilationUnit, options: CSharpOptions = {}) {
    unit = mapCSharpIdentifiers(unit) as CompilationUnit
    this.unit = unit
    this.unity = options.unity === true
    this.emitRuntimeCode = options.runtime !== false
    this.emitEntryCode = options.entry !== false
    this.unityGlobals = options.unityGlobals ?? 'Csay全局'
    this.unityImports = options.unityImports ?? []
    this.unityUi = options.unityUi !== false
    this.unityAliases = this.unity && options.unityAliases
      ? new Map([...options.unityAliases].map(([name, alias]) => [csharpIdentifier(name), alias])) : undefined
    this.skipDecls = new Set([...(options.skipDecls ?? [])].map(csharpIdentifier))
    this.entryName = csharpIdentifier(options.entryName ?? 'Csay入口')
    this.sourcePath = options.sourcePath && !/["\r\n]/.test(options.sourcePath) ? options.sourcePath : undefined
    this.hotEntry = options.hotEntry
    this.hotComponent = options.hotComponent
    for (const s of unit.stmts) {
      if (s.kind !== 'localFunc') continue
      if (s.genericInstance) {
        this.genericFunctionReturns.set(s.name, s.ret)
        if (this.unity) this.unityFunctionNames.set(s.name, `${this.entryName}__${s.name}`)
      }
      const list = this.funcParams.get(s.name) ?? []
      list.push(s.params.map((p) => p.type))
      this.funcParams.set(s.name, list)
    }
    flatten(unit.decls, this.decls)
    for (const d of this.decls) {
      this.typeKind.set(d.name, d.kind)
      this.typeName.set(d.name, d.name)
      if ((d.kind === 'class' || d.kind === 'struct' || d.kind === 'interface') && (d.typeParams?.length ?? 0) > 0) {
        this.genericTypes.add(d.name)
      }
      if (d.kind === 'class' || d.kind === 'struct' || d.kind === 'interface') {
        const methods = new Map<string, TypeRef[][]>()
        for (const m of d.members) {
          if (m.kind === 'method' || m.kind === 'ctor') {
            const list = methods.get(m.name) ?? []
            list.push(m.params.map((p) => p.type))
            methods.set(m.name, list)
          }
          if (m.kind === 'ctor') {
            const list = this.ctorDefaults.get(d.name) ?? []
            list.push(m.params.map((p) => p.def))
            this.ctorDefaults.set(d.name, list)
          }
          if (m.kind === 'field') this.memberTypes.set(m.name, m.type)
          else if (m.kind === 'method' || m.kind === 'ifaceMethod') this.memberTypes.set(m.name, m.ret)
          else if (m.kind === 'prop' || m.kind === 'ifaceProp') this.memberTypes.set(m.name, m.type)
          if (m.kind === 'field' && m.modifiers.includes('常') && m.init !== null) {
            this.constFields.set(m.name, m.init)
          }
        }
        this.methodParams.set(d.name, methods)
      }
    }
    // 限定名只保留最后一段；Csay 的声明在语义层已经保证同名不冲突。
    for (const d of unit.decls) this.collectNames(d, '')
  }

  private collectNames(d: Decl, prefix: string): void {
    if (d.kind !== 'namespace') return
    const ns = prefix === '' ? d.name : `${prefix}.${d.name}`
    for (const child of d.decls) {
      if (child.kind === 'namespace') {
        this.collectNames(child, ns)
      } else {
        const full = `${ns}.${child.name}`
        this.typeKind.set(full, child.kind)
        this.typeName.set(full, child.name)
        if ((child.kind === 'class' || child.kind === 'struct' || child.kind === 'interface') &&
            (child.typeParams?.length ?? 0) > 0) {
          this.genericTypes.add(full)
        }
      }
    }
  }

  private emitImports(): void {
    this.push('// 由 Csay 生成')
    this.push('#nullable enable annotations')
    this.push('using System;')
    this.push('using System.IO;')
    this.push('using System.Collections.Generic;')
    this.push('using System.Collections;')
    if (!this.unity && !this.hotEntry) {
      this.push('using System.Text.Json;')
      this.push('using System.Text.Json.Nodes;')
    }
    this.push('using System.Text.RegularExpressions;')
    if (this.unity) this.push('#if !UNITY_WEBGL || UNITY_EDITOR')
    this.push('using System.Diagnostics;')
    if (this.unity) this.push('#endif')
    this.push('using System.Runtime.InteropServices;')
    if (this.unity) {
      this.push('using UnityEngine;')
      this.push('#if UNITY_6000_0_OR_NEWER || UNITY_7000_0_OR_NEWER')
      this.push('using CsayPhysicsMaterial = UnityEngine.PhysicsMaterial;')
      this.push('using CsayPhysicsMaterialCombine = UnityEngine.PhysicsMaterialCombine;')
      this.push('#else')
      this.push('using CsayPhysicsMaterial = UnityEngine.PhysicMaterial;')
      this.push('using CsayPhysicsMaterialCombine = UnityEngine.PhysicMaterialCombine;')
      this.push('#endif')
    }
    if (this.unity && this.emitEntryCode) {
      this.push(`using static ${this.unityGlobals};`)
      for (const imported of this.unityImports) this.push(`using static ${imported};`)
    }
    this.push('')
  }

  generate(): string {
    this.emitImports()
    if (this.emitRuntimeCode) this.emitRuntime()
    for (const d of this.decls) {
      if (this.skipDecls.has(d.name)) continue
      this.withHotSource(d.sourceFile, () => this.emitDecl(d))
    }
    if (this.emitEntryCode) this.emitEntry()
    return this.out.join('\n') + '\n'
  }

  generateUnityFiles(): { name: string; code: string }[] {
    const files: { name: string; code: string }[] = []
    const names = new Set<string>()
    const emitFile = (name: string, emit: () => void) => {
      const key = name.toLowerCase()
      if (names.has(key)) throw new CSharpUnsupported(`Unity 输出文件名冲突：「${name}」`)
      names.add(key)
      this.out = []
      this.emitImports()
      emit()
      files.push({ name: `${name}.cs`, code: this.out.join('\n') + '\n' })
    }
    const declarations = this.decls.filter(d => !this.skipDecls.has(d.name) && !UNITY_PRELUDE_TYPES.has(d.name))
    for (const decl of declarations) {
      if (decl.kind === 'class') emitFile(decl.name, () => this.emitDecl(decl))
    }
    emitFile('Csay全局', () => {
      for (const decl of declarations) {
        if (decl.kind !== 'class') this.emitDecl(decl)
      }
      this.emitUnityGlobals()
    })
    if (this.unit.stmts.some(s => s.kind !== 'localFunc' && s.kind !== 'var' && s.kind !== 'empty')) {
      emitFile(this.entryName, () => this.emitUnityStart())
    }
    return files
  }

  // ---------------- 基础设施 ----------------

  private push(line = ''): void {
    this.out.push('    '.repeat(this.indent) + line)
  }

  private sourceLine(line: number): void {
    if (this.sourcePath && !this.captured && line > 0) this.push(`#line ${line} "${this.sourcePath}"`)
  }

  private withHotSource(file: string | undefined, emit: () => void): void {
    if (!this.hotEntry) { emit(); return }
    const previous = this.sourcePath
    const source = relative(dirname(this.hotEntry), file ?? this.hotEntry).replaceAll('\\', '/')
    this.sourcePath = /["\r\n]/.test(source) ? undefined : source
    try { emit() }
    finally {
      this.sourcePath = previous
      if (source && !/["\r\n]/.test(source)) this.push('#line default')
    }
  }

  private open(line: string): void {
    this.push(line)
    this.push('{')
    this.indent++
  }

  private close(): void {
    this.indent--
    this.push('}')
  }

  private next(prefix: string): string {
    return `${prefix}${this.fresh++}`
  }

  private isDelegateType(t: string | null): boolean {
    const name = (t ?? '').replace(/^委托:/, '')
    return this.typeKind.get(name) === 'delegate' || /^global::System\.(?:Action|Func)(?:<|$)/.test(name)
  }

  private isInterfaceType(t: string | null): boolean {
    return this.typeKind.get(t ?? '') === 'interface'
  }

  private resolveType(t: TypeRef): string {
    if (t.kind === 'array') {
      const elem = this.resolveType(t.elem)
      if (elem === 'void') throw new CSharpUnsupported('不能声明 void 数组')
      // Csay 的数组可增删，长度也会变化；C# 里用 List<T> 承载。
      return `List<${elem}>`
    }
    if (t.kind === 'named' && t.name.endsWith('?')) {
      const base = this.resolveType({ ...t, name: t.name.slice(0, -1) })
      return `${base}?`
    }
    const name = this.typeName.get(t.name) ?? t.name.split('.').pop() ?? t.name
    const signature = builtinCallable(t, this.typeKind.has(name))
    if (signature) {
      const invalid = callableTypeError(signature)
      if (invalid) throw new CSharpUnsupported(invalid)
      const args = signature.params.map((p) => this.resolveType(p))
      if (signature.kind === 'Func') args.push(this.resolveType(signature.ret))
      return `global::System.${signature.kind}${args.length ? '<' + args.join(', ') + '>' : ''}`
    }
    if (this.unity && UNITY_TYPES[name] !== undefined) return UNITY_TYPES[name]
    if (this.unity && UNITY_ENUM_MEMBERS[name] !== undefined) return UNITY_ENUM_MEMBERS[name][0]
    const unityAlias = this.unityAliases?.get(name)
    if (unityAlias) return `global::${unityAlias.nativeType}`
    if (PRIM[name] !== undefined) return PRIM[name]
    if (this.genericTypes.has(t.name) && t.typeArgs.length === 0) {
      throw new CSharpUnsupported(`暂不支持省略泛型类型实参「${t.name}」`)
    }
    if (ERRORS[name] !== undefined) return ERRORS[name]
    const container = CONTAINERS[name]
    if (container !== undefined) {
      if (t.typeArgs.length === 0) throw new CSharpUnsupported(`${name} 需要类型参数`)
      return `${container}<${t.typeArgs.map((x) => this.resolveType(x)).join(', ')}>`
    }
    if (t.name === '任意') return 'object'
    if (t.name === '条目') {
      throw new CSharpUnsupported(`C# 后端暂不支持类型「${t.name}」`)
    }
    const args = t.typeArgs.length === 0
      ? ''
      : `<${t.typeArgs.map((x) => this.resolveType(x)).join(', ')}>`
    return `${name}${args}`
  }

  private typeParams(d: ClassLike): string {
    const ps = d.typeParams ?? []
    if (ps.length === 0) return ''
    let out = `<${ps.join(', ')}>`
    for (const p of ps) {
      const cs = d.typeConstraints?.[p]
      if (cs !== undefined && cs.length > 0) {
        out += ` where ${p} : ${cs.map((x) => this.resolveType(x)).join(', ')}`
      }
    }
    return out
  }

  private visibility(ms: Modifier[]): string {
    if (ms.includes('公开')) return 'public '
    if (ms.includes('保护')) return 'protected '
    if (ms.includes('内部')) return 'internal '
    if (ms.includes('私有')) return 'private '
    return ''
  }

  private typeModifiers(ms: Modifier[]): string {
    let out = this.visibility(ms)
    if (out === 'private ' || out === 'protected ' || out === 'protected internal ') out = 'internal '
    if (out === '') out = 'public '
    if (ms.includes('静态')) out += 'static '
    if (ms.includes('抽象')) out += 'abstract '
    return out
  }

  private memberModifiers(m: Member & { modifiers: Modifier[] }, forField: boolean): string {
    const ms = m.modifiers
    const isConst = forField && ms.includes('常')
    let out = this.visibility(ms)
    if (ms.includes('静态') && !isConst) out += 'static '
    if (ms.includes('覆盖')) out += 'override '
    else if (ms.includes('虚拟')) out += 'virtual '
    else if (ms.includes('抽象')) out += 'abstract '
    if (forField) {
      if (isConst) out += 'const '
      else if (ms.includes('只读')) out += 'readonly '
    }
    return out
  }

  private params(params: Param[]): string {
    return params.map((p) => {
      this.setLocalType(p.name, p.type)
      const mode = p.mode === 'ref' ? 'ref ' : p.mode === 'out' ? 'out ' : ''
      const def = p.def === null ? '' : ` = ${this.expr(p.def)}`
      return `${mode}${this.resolveType(p.type)} ${p.name}${def}`
    }).join(', ')
  }

  private setLocalType(name: string, type: TypeRef): void {
    if (this.localTypes.get(name) === type) return
    this.localTypes.set(name, type)
    this.expressionTypes = undefined
  }

  private arg(a: Expr, expected?: string, rendered?: string): string {
    if (a.kind === 'named') return `${a.name}: ${this.expr(a.value, expected)}`
    if (a.kind === 'byref') return `${a.mode === 'ref' ? 'ref' : 'out'} ${this.expr(a.expr)}`
    const value = rendered === undefined || a.kind === 'int' || a.kind === 'float' || a.kind === 'array'
      ? this.expr(a, expected) : rendered
    if (expected === 'Csay十进制') {
      const type = this.exprType(a)
      if (type === 'Csay十进制') return value
      if (a.kind === 'float' || a.kind === 'int') return value
      if (type === 'double' || type === 'float') return `Csay十进制.从双精度(${value})`
      return `Csay十进制.从长((long)(${value}))`
    }
    return expected !== undefined && ASSIGN_CASTS.has(expected) ? `(${expected})(${value})` : value
  }

  private baseList(d: ClassLike): string {
    if (d.bases.length === 0) return ''
    const names = d.bases.map((b) => this.resolveType(b))
    if (d.kind === 'interface') return ` : ${names.join(', ')}`
    const ifaces = names.filter((_, i) => {
      const b = d.bases[i]
      return b.kind === 'named' && this.typeKind.get(b.name) === 'interface'
    })
    if (d.kind === 'struct') {
      return ifaces.length === 0 ? '' : ` : ${ifaces.join(', ')}`
    }
    const base = names.find((_, i) => {
      const b = d.bases[i]
      return b.kind === 'named' && this.typeKind.get(b.name) !== 'interface'
    })
    const all = base === undefined ? ifaces : [base, ...ifaces]
    return all.length === 0 ? '' : ` : ${all.join(', ')}`
  }

  /** 有 Unity 生命周期方法的类自动视为 MonoBehaviour；带基类或泛型参数时保持普通类。 */
  private isUnityBehaviour(d: Decl): boolean {
    if (!this.unity || d.kind !== 'class') return false
    if (d.bases.some(b => b.kind === 'named' && b.name === 'MonoBehaviour')) return true
    if (d.bases.length > 0) return false
    if ((d.typeParams?.length ?? 0) > 0 || d.modifiers.includes('抽象')) return false
    return d.members.some((m) => {
      if (m.kind !== 'method' || m.modifiers.includes('静态')) return false
      if (UNITY_LIFECYCLE[m.name] === undefined || this.resolveType(m.ret) !== 'void') return false
      if (m.params.length === 0) return true
      if (!UNITY_COLLISION_LIFECYCLE.has(m.name) || m.params.length !== 1) return false
      const t = this.resolveType(m.params[0].type)
      return t === 'Collision' || t === 'Collider'
    })
  }

  private emitDecl(d: Decl): void {
    this.sourceLine(d.line)
    if (this.unity && (Object.hasOwn(UNITY_TYPES, d.name) || Object.hasOwn(UNITY_ENUM_MEMBERS, d.name))) return
    if (d.kind === 'enum') {
      this.push(`${this.typeModifiers(d.modifiers)}enum ${d.name}`)
      this.push('{')
      this.indent++
      for (const item of d.items) {
        const v = item.value === null ? '' : ` = ${this.expr(item.value)}`
        this.push(`${item.name}${v},`)
      }
      this.indent--
      this.push('}')
      this.push('')
      return
    }
    if (d.kind === 'delegate') {
      this.push(`${this.typeModifiers(d.modifiers)}delegate ${this.resolveType(d.ret)} ${d.name}(${this.params(d.params)});`)
      this.push('')
      return
    }
    if (d.kind === 'namespace') return
    const kw = d.kind === 'class' ? 'class' : d.kind === 'struct' ? 'struct' : 'interface'
    const behaviour = this.isUnityBehaviour(d)
    const bases = behaviour && d.bases.length === 0 ? ' : MonoBehaviour' : this.baseList(d)
    this.open(`${this.typeModifiers(d.modifiers)}${kw} ${d.name}${this.typeParams(d)}${bases}`)
    if (d.kind === 'class' && !d.modifiers.includes('静态')) {
      this.push(`public T __Csay克隆<T>() where T : class => (T)MemberwiseClone();`)
    }
    for (const m of d.members) this.emitMember(m, d, behaviour)
    this.close()
    this.push('')
  }

  private emitMember(m: Member, owner: ClassLike, behaviour: boolean): void {
    this.sourceLine(m.line)
    const iface = isInterface(owner)
    if (m.kind === 'field') {
      if (m.init === null && m.modifiers.includes('常')) {
        throw new CSharpUnsupported(`常字段「${m.name}」缺少初始值`)
      }
      const mods = iface ? '' : this.memberModifiers(m, true)
      const init = m.init === null ? '' : ` = ${this.expr(m.init, this.resolveType(m.type))}`
      if (behaviour && !m.modifiers.includes('公开') && !m.modifiers.includes('静态') &&
          !m.modifiers.includes('常') && !m.modifiers.includes('只读')) {
        this.push('[SerializeField]')
      }
      this.push(`${mods}${this.resolveType(m.type)} ${m.name}${init};`)
      return
    }
    if (m.kind === 'method') {
      const mods = iface ? '' : this.memberModifiers(m, false)
      const isLifecycle = behaviour && !m.modifiers.includes('静态') && this.resolveType(m.ret) === 'void' &&
        UNITY_LIFECYCLE[m.name] !== undefined &&
        (m.params.length === 0 || (UNITY_COLLISION_LIFECYCLE.has(m.name) && m.params.length === 1))
      const methodName = isLifecycle ? UNITY_LIFECYCLE[m.name] : m.name
      const head = `${mods}${this.resolveType(m.ret)} ${methodName}(${this.params(m.params)})`
      if (m.exprBody !== undefined && m.exprBody !== null) {
        this.push(`${head} => ${this.expr(m.exprBody)};`)
        return
      }
      if (m.body === null) {
        if (iface || m.modifiers.includes('抽象')) {
          this.push(`${head};`)
          return
        }
        throw new CSharpUnsupported(`方法「${m.name}」没有方法体`)
      }
      this.push(head)
      this.emitStmt(m.body)
      return
    }
    if (m.kind === 'ctor') {
      if (behaviour && m.params.length === 0 && m.baseArgs === null &&
          m.body.kind === 'block' && m.body.stmts.length === 0) {
        return
      }
      let mods = iface ? '' : this.memberModifiers(m, false)
      if (!iface && !m.modifiers.some((x) => x === '公开' || x === '私有' || x === '保护' || x === '内部')) {
        mods = 'public '
      }
      let initializer = m.baseArgs === null ? '' : ` : base(${m.baseArgs.map((x) => this.arg(x)).join(', ')})`
      if (this.unity && owner.kind === 'struct') {
        if (m.params.length === 0) throw new CSharpUnsupported('Unity C# 8 不支持显式无参结构构造器')
        initializer = ' : this()'
      }
      this.push(`${mods}${m.name}(${this.params(m.params)})${initializer}`)
      this.emitStmt(m.body)
      return
    }
    if (m.kind === 'prop') {
      const mods = iface ? '' : this.memberModifiers(m, false)
      const type = this.resolveType(m.type)
      if (m.exprBody !== undefined && m.exprBody !== null) {
        this.push(`${mods}${type} ${m.name} => ${this.expr(m.exprBody)};`)
        return
      }
      this.push(`${mods}${type} ${m.name}`)
      this.push('{')
      this.indent++
      for (const a of m.accessors) {
        this.push(`${a.kind}${iface ? ';' : ''}`)
        if (!iface) {
          this.indent++
          this.emitStmt(a.body)
          this.indent--
        }
      }
      this.indent--
      this.push('}')
      return
    }
    if (m.kind === 'ifaceMethod') {
      this.push(`${this.resolveType(m.ret)} ${m.name}(${this.params(m.params)});`)
      return
    }
    this.push(`${this.resolveType(m.type)} ${m.name} { ${m.hasGet ? 'get; ' : ''}${m.hasSet ? 'set; ' : ''}}`)
  }

  private emitDecimal(): void {
    this.open('public readonly struct Csay十进制 : IComparable<Csay十进制>')
    this.push('private readonly decimal 值;')
    this.push('private static decimal 截断(decimal v) => v - (v % 0.000000001m);')
    this.push('private Csay十进制(decimal v, bool 已量化) { 值 = 已量化 ? v : 截断(v); }')
    this.push('public static Csay十进制 从文本(string s) => new Csay十进制(decimal.Parse(s, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture), true);')
    this.push('public static Csay十进制 从长(long v) => new Csay十进制((decimal)v, true);')
    this.push('public static Csay十进制 从双精度(double v) => new Csay十进制((decimal)v, false);')
    this.push('public static implicit operator Csay十进制(long v) => 从长(v);')
    this.push('public static explicit operator long(Csay十进制 v) => (long)decimal.Truncate(v.值);')
    this.push('public static explicit operator double(Csay十进制 v) => (double)v.值;')
    this.push('public static Csay十进制 operator +(Csay十进制 a, Csay十进制 b) => new Csay十进制(a.值 + b.值, false);')
    this.push('public static Csay十进制 operator -(Csay十进制 a, Csay十进制 b) => new Csay十进制(a.值 - b.值, false);')
    this.push('public static Csay十进制 operator *(Csay十进制 a, Csay十进制 b) => new Csay十进制(a.值 * b.值, false);')
    this.push('public static Csay十进制 operator /(Csay十进制 a, Csay十进制 b) => new Csay十进制(a.值 / b.值, false);')
    this.push('public static Csay十进制 operator %(Csay十进制 a, Csay十进制 b) => new Csay十进制(a.值 % b.值, false);')
    this.push('public static Csay十进制 operator -(Csay十进制 a) => new Csay十进制(-a.值, true);')
    this.push('public static Csay十进制 绝对值(Csay十进制 a) => new Csay十进制(a.值 < 0 ? -a.值 : a.值, false);')
    this.push('public static long 向下取整(Csay十进制 a) => (long)decimal.Floor(a.值);')
    this.push('public static long 向上取整(Csay十进制 a) => (long)decimal.Ceiling(a.值);')
    this.push('public static long 截断(Csay十进制 a) => (long)decimal.Truncate(a.值);')
    this.push('public static long 四舍五入(Csay十进制 a) => (long)decimal.Round(a.值, MidpointRounding.AwayFromZero);')
    this.push('public static Csay十进制 最大(Csay十进制 a, Csay十进制 b) => a.值 >= b.值 ? a : b;')
    this.push('public static Csay十进制 最小(Csay十进制 a, Csay十进制 b) => a.值 <= b.值 ? a : b;')
    this.push('public static int 符号(Csay十进制 a) => a.值 > 0 ? 1 : a.值 < 0 ? -1 : 0;')
    this.push('public static Csay十进制 operator ++(Csay十进制 a) => new Csay十进制(a.值 + 1m, true);')
    this.push('public static Csay十进制 operator --(Csay十进制 a) => new Csay十进制(a.值 - 1m, true);')
    this.push('public static bool operator ==(Csay十进制 a, Csay十进制 b) => a.值 == b.值;')
    this.push('public static bool operator !=(Csay十进制 a, Csay十进制 b) => a.值 != b.值;')
    this.push('public static bool operator <(Csay十进制 a, Csay十进制 b) => a.值 < b.值;')
    this.push('public static bool operator >(Csay十进制 a, Csay十进制 b) => a.值 > b.值;')
    this.push('public static bool operator <=(Csay十进制 a, Csay十进制 b) => a.值 <= b.值;')
    this.push('public static bool operator >=(Csay十进制 a, Csay十进制 b) => a.值 >= b.值;')
    this.push('public int CompareTo(Csay十进制 other) => 值.CompareTo(other.值);')
    this.push('public override string ToString() => 值.ToString("0.#########", System.Globalization.CultureInfo.InvariantCulture);')
    this.push('public override bool Equals(object o) => o is Csay十进制 d && 值 == d.值;')
    this.push('public override int GetHashCode() => 值.GetHashCode();')
    this.close()
  }

  private emitDotNetJson(): void {
    this.open('private static JsonNode JSON根(string json)')
    this.push('try')
    this.push('{')
    this.indent++
    this.push('var root = JsonNode.Parse(json);')
    this.push('if (root is JsonObject || root is JsonArray) return root;')
    this.push('throw new FormatException();')
    this.indent--
    this.push('}')
    this.push('catch (JsonException) { throw new FormatException(); }')
    this.close()
    this.open('private static JsonNode JSON取节点(JsonNode node, List<object> tokens)')
    this.push('foreach (var token in tokens)')
    this.push('{')
    this.indent++
    this.push('if (token is int index)')
    this.push('{')
    this.indent++
    this.push('if (!(node is JsonArray array) || index < 0 || index >= array.Count) throw new FormatException();')
    this.push('node = array[index];')
    this.indent--
    this.push('}')
    this.push('else')
    this.push('{')
    this.indent++
    this.push('if (!(node is JsonObject obj) || !obj.TryGetPropertyValue((string)token, out node)) throw new FormatException();')
    this.indent--
    this.push('}')
    this.indent--
    this.push('}')
    this.push('return node;')
    this.close()
    this.open('private static string JSON字段值(JsonElement value)')
    this.push('if (value.ValueKind == JsonValueKind.String) return value.GetString() ?? "";')
    this.push('if (value.ValueKind == JsonValueKind.True) return "真";')
    this.push('if (value.ValueKind == JsonValueKind.False) return "假";')
    this.push('return value.GetRawText();')
    this.close()
    this.open('public static Dictionary<string, string> JSON解析(string json)')
    this.push('var map = new Dictionary<string, string>();')
    this.push('try')
    this.push('{')
    this.indent++
    this.push('using var doc = JsonDocument.Parse(json);')
    this.push('var root = doc.RootElement;')
    this.push('if (root.ValueKind == JsonValueKind.Object)')
    this.push('{')
    this.indent++
    this.push('foreach (var prop in root.EnumerateObject())')
    this.push('{')
    this.indent++
    this.push('map[prop.Name] = JSON字段值(prop.Value);')
    this.indent--
    this.push('}')
    this.indent--
    this.push('}')
    this.push('else if (root.ValueKind == JsonValueKind.Array)')
    this.push('{')
    this.indent++
    this.push('int index = 0;')
    this.push('foreach (var item in root.EnumerateArray())')
    this.push('{')
    this.indent++
    this.push('map["[" + index + "]"] = JSON字段值(item);')
    this.push('index++;')
    this.indent--
    this.push('}')
    this.indent--
    this.push('}')
    this.push('else throw new FormatException();')
    this.indent--
    this.push('}')
    this.push('catch (JsonException) { throw new FormatException(); }')
    this.push('return map;')
    this.close()
    this.open('public static string JSON取值(string json, string path)')
    this.push('try')
    this.push('{')
    this.indent++
    this.push('using var doc = JsonDocument.Parse(json);')
    this.push('var node = doc.RootElement;')
    this.push('if (node.ValueKind != JsonValueKind.Object && node.ValueKind != JsonValueKind.Array) throw new FormatException();')
    this.push('foreach (var token in JSON标记(path))')
    this.push('{')
    this.indent++
    this.push('if (token is int index)')
    this.push('{')
    this.indent++
    this.push('if (node.ValueKind != JsonValueKind.Array || index < 0 || index >= node.GetArrayLength()) throw new FormatException();')
    this.push('node = node[index];')
    this.indent--
    this.push('}')
    this.push('else')
    this.push('{')
    this.indent++
    this.push('if (node.ValueKind != JsonValueKind.Object || !node.TryGetProperty((string)token, out node)) throw new FormatException();')
    this.indent--
    this.push('}')
    this.indent--
    this.push('}')
    this.push('if (node.ValueKind == JsonValueKind.String) return node.GetString() ?? "";')
    this.push('return node.GetRawText();')
    this.indent--
    this.push('}')
    this.push('catch (JsonException) { throw new FormatException(); }')
    this.close()
    this.open('public static string JSON设置(string json, string path, string value)')
    this.push('var root = JSON根(json);')
    this.push('var tokens = JSON标记(path);')
    this.push('JsonNode replacement;')
    this.push('try')
    this.push('{')
    this.indent++
    this.push('using var doc = JsonDocument.Parse(value);')
    this.push('replacement = JsonNode.Parse(value);')
    this.indent--
    this.push('}')
    this.push('catch (JsonException) { throw new FormatException(); }')
    this.push('var parent = JSON取节点(root, tokens.GetRange(0, tokens.Count - 1));')
    this.push('var last = tokens[tokens.Count - 1];')
    this.push('if (last is int index)')
    this.push('{')
    this.indent++
    this.push('if (!(parent is JsonArray array) || index < 0 || index >= array.Count) throw new FormatException();')
    this.push('array[index] = replacement;')
    this.indent--
    this.push('}')
    this.push('else')
    this.push('{')
    this.indent++
    this.push('if (!(parent is JsonObject obj) || !obj.ContainsKey((string)last)) throw new FormatException();')
    this.push('obj[(string)last] = replacement;')
    this.indent--
    this.push('}')
    this.push('return root.ToJsonString(JSON选项);')
    this.close()
  }

  private emitRuntime(): void {
    this.emitDecimal()
    if (this.unity) {
      this.push('#if UNITY_6000_6_OR_NEWER || UNITY_7000_0_OR_NEWER')
      this.push('[global::Unity.Scripting.LifecycleManagement.NoAutoStaticsCleanup]')
      this.push('#endif')
    }
    this.open(this.unity ? 'public static partial class Csay运行时' : 'public static class Csay运行时')
    this.push('private static readonly Dictionary<int, StreamReader> 读文件句柄 = new Dictionary<int, StreamReader>();')
    this.push('private static readonly Dictionary<int, StreamWriter> 写文件句柄 = new Dictionary<int, StreamWriter>();')
    this.push('private static readonly Dictionary<int, bool> 读文件末尾 = new Dictionary<int, bool>();')
    this.push('private static int 下一个文件句柄 = 0;')
    if (!this.unity && !this.hotEntry) {
      this.push('private static readonly System.Text.Json.JsonSerializerOptions JSON选项 = new System.Text.Json.JsonSerializerOptions { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping };')
    }
    if (this.unity) this.emitUnityFileCleanup()
    if (this.hotEntry) {
      this.open('public static void CloseHotFiles()')
      this.push('foreach (var reader in 读文件句柄.Values) reader.Dispose();')
      this.push('foreach (var writer in 写文件句柄.Values) writer.Dispose();')
      this.close()
    }
    this.open('public static int 打开文件(string path, string mode)')
    this.push('try')
    this.push('{')
    this.indent++
    this.push('if (mode == "读")')
    this.push('{')
    this.indent++
    this.push('if (!File.Exists(path)) return -1;')
    this.push('var reader = new StreamReader(path);')
    this.push('int handle = 下一个文件句柄++;')
    this.push('读文件句柄[handle] = reader;')
    this.push('读文件末尾[handle] = false;')
    this.push('return handle;')
    this.indent--
    this.push('}')
    this.push('if (mode == "写" || mode == "追加")')
    this.push('{')
    this.indent++
    this.push('var writer = new StreamWriter(path, mode == "追加", new System.Text.UTF8Encoding(false));')
    this.push('int handle = 下一个文件句柄++;')
    this.push('写文件句柄[handle] = writer;')
    this.push('读文件末尾[handle] = false;')
    this.push('return handle;')
    this.indent--
    this.push('}')
    this.push('return -1;')
    this.indent--
    this.push('}')
    this.push('catch { return -1; }')
    this.close()
    this.open('public static string 读文件行(int handle)')
    this.push('if (!读文件句柄.TryGetValue(handle, out var reader)) return "";')
    this.push('try')
    this.push('{')
    this.indent++
    this.push('string line = reader.ReadLine();')
    this.push('if (line == null)')
    this.push('{')
    this.indent++
    this.push('读文件末尾[handle] = true;')
    this.push('return "";')
    this.indent--
    this.push('}')
    this.push('return line;')
    this.indent--
    this.push('}')
    this.push('catch { 读文件末尾[handle] = true; return ""; }')
    this.close()
    this.open('public static bool 写文件行(int handle, string text)')
    this.push('if (!写文件句柄.TryGetValue(handle, out var writer)) return false;')
    this.push('try')
    this.push('{')
    this.indent++
    this.push('writer.Write(text);')
    this.push('writer.Write(\'\\n\');')
    this.push('return true;')
    this.indent--
    this.push('}')
    this.push('catch { return false; }')
    this.close()
    this.open('public static bool 文件末尾(int handle)')
    this.push('if (读文件末尾.TryGetValue(handle, out var eof)) return eof;')
    this.push('return true;')
    this.close()
    this.open('public static void 关闭文件(int handle)')
    this.push('if (读文件句柄.TryGetValue(handle, out var reader))')
    this.push('{')
    this.indent++
    this.push('reader.Dispose();')
    this.push('读文件句柄.Remove(handle);')
    this.push('读文件末尾.Remove(handle);')
    this.indent--
    this.push('}')
    this.push('if (写文件句柄.TryGetValue(handle, out var writer))')
    this.push('{')
    this.indent++
    this.push('writer.Dispose();')
    this.push('写文件句柄.Remove(handle);')
    this.push('读文件末尾.Remove(handle);')
    this.indent--
    this.push('}')
    this.close()
    this.open('public static List<string> 切分(string text, string sep)')
    this.push('var list = new List<string>();')
    this.push('if (sep.Length == 0)')
    this.push('{')
    this.indent++
    this.push('int i = 0;')
    this.push('while (i < text.Length)')
    this.push('{')
    this.indent++
    this.push('int width = char.IsSurrogatePair(text, i) ? 2 : 1;')
    this.push('list.Add(text.Substring(i, width));')
    this.push('i += width;')
    this.indent--
    this.push('}')
    this.indent--
    this.push('}')
    this.push('else')
    this.push('{')
    this.indent++
    this.push('int start = 0;')
    this.push('int i = 0;')
    this.push('while (i + sep.Length <= text.Length)')
    this.push('{')
    this.indent++
    this.push('if (string.CompareOrdinal(text, i, sep, 0, sep.Length) == 0)')
    this.push('{')
    this.indent++
    this.push('list.Add(text.Substring(start, i - start));')
    this.push('i += sep.Length;')
    this.push('start = i;')
    this.indent--
    this.push('}')
    this.push('else i++;')
    this.indent--
    this.push('}')
    this.push('list.Add(text.Substring(start));')
    this.indent--
    this.push('}')
    this.push('return list;')
    this.close()
    this.open('public static string 转大写文本(string text)')
    this.push('var chars = text.ToCharArray();')
    this.push('for (int i = 0; i < chars.Length; i++) if (chars[i] >= (char)97 && chars[i] <= (char)122) chars[i] = (char)(chars[i] - 32);')
    this.push('return new string(chars);')
    this.close()
    this.open('public static string 转小写文本(string text)')
    this.push('var chars = text.ToCharArray();')
    this.push('for (int i = 0; i < chars.Length; i++) if (chars[i] >= (char)65 && chars[i] <= (char)90) chars[i] = (char)(chars[i] + 32);')
    this.push('return new string(chars);')
    this.close()
    this.open('public static string 去除空白文本(string text)')
    this.push('int start = 0;')
    this.push('int end = text.Length;')
    this.push('while (start < end && (text[start] == (char)32 || text[start] == (char)9 || text[start] == (char)10 || text[start] == (char)13)) start++;')
    this.push('while (end > start && (text[end - 1] == (char)32 || text[end - 1] == (char)9 || text[end - 1] == (char)10 || text[end - 1] == (char)13)) end--;')
    this.push('return text.Substring(start, end - start);')
    this.close()
    this.open('public static bool IsSpace(char c)')
    this.push('return c == (char)32 || c == (char)9 || c == (char)10 || c == (char)13 || c == (char)12 || c == (char)11;')
    this.close()
    this.open('public static List<string> 切分空白(string text)')
    this.push('var list = new List<string>();')
    this.push('int i = 0;')
    this.push('while (i < text.Length)')
    this.push('{')
    this.indent++
    this.push('while (i < text.Length && IsSpace(text[i])) i++;')
    this.push('if (i >= text.Length) break;')
    this.push('int start = i;')
    this.push('while (i < text.Length && !IsSpace(text[i])) i++;')
    this.push('list.Add(text.Substring(start, i - start));')
    this.indent--
    this.push('}')
    this.push('return list;')
    this.close()
    this.open('public static string 替换文本(string text, string from, string to)')
    this.push('if (from.Length == 0) return text;')
    this.push('return text.Replace(from, to);')
    this.close()
    this.open('private static int 文本偏移(string text, int offset, int count)')
    this.push('while (offset < text.Length && count > 0) { offset += char.IsSurrogatePair(text, offset) ? 2 : 1; count--; }')
    this.push('return offset;')
    this.close()
    this.open('public static string 文本下标(string text, int index)')
    this.push('if (index < 0) return "";')
    this.push('int start = 文本偏移(text, 0, index);')
    this.push('return text.Substring(start, 文本偏移(text, start, 1) - start);')
    this.close()
    this.open('public static string 截取(string text, int from, int to)')
    this.push('text = text ?? "";')
    this.push('if (from < 0) from = 0;')
    this.push('if (to <= from) return "";')
    this.push('int start = 文本偏移(text, 0, from);')
    this.push('return text.Substring(start, 文本偏移(text, start, to - from) - start);')
    this.close()
    this.open('public static bool 开头是(string text, string prefix)')
    this.push('return (text ?? "").StartsWith(prefix ?? "", global::System.StringComparison.Ordinal);')
    this.close()
    this.open('public static bool 结尾是(string text, string suffix)')
    this.push('return (text ?? "").EndsWith(suffix ?? "", global::System.StringComparison.Ordinal);')
    this.close()
    this.open('public static bool 集合添加<T>(List<T> list, T value)')
    this.push('if (list.Contains(value)) return false;')
    this.push('list.Add(value);')
    this.push('return true;')
    this.close()
    this.open('public static T 出队<T>(List<T> list)')
    this.push('if (list.Count == 0) throw new IndexOutOfRangeException("空队列");')
    this.push('T value = list[0];')
    this.push('list.RemoveAt(0);')
    this.push('return value;')
    this.close()
    this.open('public static T 出栈<T>(List<T> list)')
    this.push('if (list.Count == 0) throw new IndexOutOfRangeException("空栈");')
    this.push('T value = list[list.Count - 1];')
    this.push('list.RemoveAt(list.Count - 1);')
    this.push('return value;')
    this.close()
    this.open('public class 表条目<TKey, TValue>')
    this.push('public TKey 键;')
    this.push('public TValue 值;')
    this.open('public 表条目(TKey key, TValue value)')
    this.push('键 = key;')
    this.push('值 = value;')
    this.close()
    this.close()
    this.open('public static List<表条目<TKey, TValue>> 条目<TKey, TValue>(Dictionary<TKey, TValue> map)')
    this.push('var list = new List<表条目<TKey, TValue>>();')
    this.push('foreach (var pair in map) list.Add(new 表条目<TKey, TValue>(pair.Key, pair.Value));')
    this.push('return list;')
    this.close()
    this.open('public static TValue 取值<TKey, TValue>(this Dictionary<TKey, TValue> map, TKey key, TValue fallback)')
    this.push('if (map == null) return fallback;')
    this.push('TValue value;')
    this.push('return map.TryGetValue(key, out value) ? value : fallback;')
    this.close()
    this.open('public static void 设置<TKey, TValue>(this Dictionary<TKey, TValue> map, TKey key, TValue value)')
    this.push('map[key] = value;')
    this.close()
    this.open('public static bool 含<TKey, TValue>(this Dictionary<TKey, TValue> map, TKey key)')
    this.push('return map != null && map.ContainsKey(key);')
    this.close()
    this.open('public static void 排序<T>(List<T> list)')
    this.push('list.Sort();')
    this.close()
    this.open('public static void 排序(List<string> list)')
    this.push('list.Sort(StringComparer.Ordinal);')
    this.close()
    this.open('public static void 反转<T>(List<T> list)')
    this.push('list.Reverse();')
    this.close()
    this.open('public static void 去重<T>(List<T> list)')
    this.push('var seen = new HashSet<T>();')
    this.push('int write = 0;')
    this.push('for (int read = 0; read < list.Count; read++)')
    this.push('{')
    this.indent++
    this.push('if (seen.Add(list[read])) list[write++] = list[read];')
    this.indent--
    this.push('}')
    this.push('list.RemoveRange(write, list.Count - write);')
    this.close()
    this.open('public static int 查找<T>(List<T> list, T value)')
    this.push('return list.IndexOf(value);')
    this.close()
    this.open('public static List<T> 切片<T>(List<T> list, int start, int end)')
    this.push('return list.GetRange(start, end - start);')
    this.close()
    this.open('private static T[] 列表快照<T>(List<T> list)')
    this.push('return list == null ? global::System.Array.Empty<T>() : list.ToArray();')
    this.close()
    this.open('public static List<T> 筛选<T>(List<T> list, global::System.Func<T, bool> predicate)')
    this.push('var result = new List<T>();')
    this.push('foreach (T item in 列表快照(list)) if (predicate(item)) result.Add(item);')
    this.push('return result;')
    this.close()
    this.open('public static List<TResult> 映射<T, TResult>(List<T> list, global::System.Func<T, TResult> transform)')
    this.push('var snapshot = 列表快照(list);')
    this.push('var result = new List<TResult>(snapshot.Length);')
    this.push('foreach (T item in snapshot) result.Add(transform(item));')
    this.push('return result;')
    this.close()
    this.open('public static bool 任一<T>(List<T> list, global::System.Func<T, bool> predicate)')
    this.push('foreach (T item in 列表快照(list)) if (predicate(item)) return true;')
    this.push('return false;')
    this.close()
    this.open('public static bool 全部<T>(List<T> list, global::System.Func<T, bool> predicate)')
    this.push('foreach (T item in 列表快照(list)) if (!predicate(item)) return false;')
    this.push('return true;')
    this.close()
    this.open('public static TResult 归并<T, TResult>(List<T> list, TResult result, global::System.Func<TResult, T, TResult> combine)')
    this.push('foreach (T item in 列表快照(list)) result = combine(result, item);')
    this.push('return result;')
    this.close()
    this.open('public static Dictionary<TKey, List<T>> 分组<T, TKey>(List<T> list, global::System.Func<T, TKey> select)')
    this.push('var result = new Dictionary<TKey, List<T>>();')
    this.push('foreach (T item in 列表快照(list))')
    this.push('{')
    this.indent++
    this.push('TKey key = select(item);')
    this.push('if (typeof(TKey) == typeof(string) && (object)key == null) key = (TKey)(object)"";')
    this.push('if (!result.TryGetValue(key, out var items)) result.Add(key, items = new List<T>());')
    this.push('items.Add(item);')
    this.indent--
    this.push('}')
    this.push('return result;')
    this.close()
    this.open('public static T 最大<T>(List<T> list)')
    this.push('if (list == null || list.Count == 0) return default;')
    this.push('T best = list[0];')
    this.push('var cmp = Comparer<T>.Default;')
    this.push('for (int i = 1; i < list.Count; i++) if (cmp.Compare(list[i], best) > 0) best = list[i];')
    this.push('return best;')
    this.close()
    this.open('public static string 最大(List<string> list)')
    this.push('if (list == null || list.Count == 0) return "";')
    this.push('string best = list[0];')
    this.push('for (int i = 1; i < list.Count; i++) if (StringComparer.Ordinal.Compare(list[i], best) > 0) best = list[i];')
    this.push('return best;')
    this.close()
    this.open('public static T 最小<T>(List<T> list)')
    this.push('if (list == null || list.Count == 0) return default;')
    this.push('T best = list[0];')
    this.push('var cmp = Comparer<T>.Default;')
    this.push('for (int i = 1; i < list.Count; i++) if (cmp.Compare(list[i], best) < 0) best = list[i];')
    this.push('return best;')
    this.close()
    this.open('public static string 最小(List<string> list)')
    this.push('if (list == null || list.Count == 0) return "";')
    this.push('string best = list[0];')
    this.push('for (int i = 1; i < list.Count; i++) if (StringComparer.Ordinal.Compare(list[i], best) < 0) best = list[i];')
    this.push('return best;')
    this.close()
    this.open('public static void 删除<T>(List<T> list, int index)')
    this.push('list.RemoveAt(index);')
    this.close()
    this.open('public static void 删除<TKey, TValue>(Dictionary<TKey, TValue> map, TKey key)')
    this.push('map.Remove(key);')
    this.close()
    this.open('public static void 删除<T>(HashSet<T> set, T value)')
    this.push('set.Remove(value);')
    this.close()
    this.open('public static void 清空<T>(List<T> list)')
    this.push('list.Clear();')
    this.close()
    this.open('public static void 清空<TKey, TValue>(Dictionary<TKey, TValue> map)')
    this.push('map.Clear();')
    this.close()
    this.open('public static void 清空<T>(HashSet<T> set)')
    this.push('set.Clear();')
    this.close()
    this.open('public static bool 含(this string text, string value)')
    this.push('return text.Contains(value);')
    this.close()
    if (this.unity || this.hotEntry) {
      for (const line of UNITY_JSON.split('\n')) this.push(line)
    } else {
      this.open('public static string JSON字符串(string s)')
      this.push('return JsonSerializer.Serialize(s, JSON选项);')
      this.close()
    }
    this.open('public static string JSON序列化(object value)')
    this.push('return JSON值(value);')
    this.close()
    this.open('private static string JSON值(object value)')
    this.push('if (value == null) return "null";')
    this.push('if (value is string s) return JSON字符串(s);')
    this.push('if (value is char c) return JSON字符串(c.ToString());')
    this.push('if (value is bool b) return b ? "true" : "false";')
    this.push('if (value is byte || value is sbyte || value is short || value is ushort || value is int || value is uint || value is long || value is ulong || value is float || value is double || value is decimal)')
    this.push('{')
    this.indent++
    this.push('return Convert.ToString(value, System.Globalization.CultureInfo.InvariantCulture);')
    this.indent--
    this.push('}')
    this.push('if (value is IDictionary dict)')
    this.push('{')
    this.indent++
    this.push('var parts = new List<string>();')
    this.push('foreach (DictionaryEntry entry in dict)')
    this.push('{')
    this.indent++
    this.push('string key;')
    this.push('if (entry.Key is bool flag) key = flag ? "真" : "假";')
    this.push('else if (entry.Key is char ch) key = ch.ToString();')
    this.push('else key = Convert.ToString(entry.Key, System.Globalization.CultureInfo.InvariantCulture);')
    this.push('parts.Add(JSON字符串(key) + ":" + JSON值(entry.Value));')
    this.indent--
    this.push('}')
    this.push('return "{" + string.Join(",", parts) + "}";')
    this.indent--
    this.push('}')
    this.push('if (value is IEnumerable seq)')
    this.push('{')
    this.indent++
    this.push('var parts = new List<string>();')
    this.push('foreach (var item in seq) parts.Add(JSON值(item));')
    this.push('return "[" + string.Join(",", parts) + "]";')
    this.indent--
    this.push('}')
    this.push('return JSON字符串(Convert.ToString(value, System.Globalization.CultureInfo.InvariantCulture));')
    this.close()
    this.open('private static List<object> JSON标记(string path)')
    this.push('if (string.IsNullOrEmpty(path)) throw new FormatException();')
    this.push('var tokens = new List<object>();')
    this.push('int i = 0;')
    this.push('while (i < path.Length)')
    this.push('{')
    this.indent++
    this.push('if (path[i] == \'[\')')
    this.push('{')
    this.indent++
    this.push('int end = path.IndexOf(\']\', i + 1);')
    this.push('if (end < 0) throw new FormatException();')
    this.push('int index;')
    this.push('if (!int.TryParse(path.AsSpan(i + 1, end - i - 1), System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out index)) throw new FormatException();')
    this.push('tokens.Add(index);')
    this.push('i = end + 1;')
    this.indent--
    this.push('}')
    this.push('else')
    this.push('{')
    this.indent++
    this.push('int start = i;')
    this.push('while (i < path.Length && path[i] != \'.\' && path[i] != \'[\') i++;')
    this.push('if (i == start) throw new FormatException();')
    this.push('tokens.Add(path.Substring(start, i - start));')
    this.indent--
    this.push('}')
    this.push('if (i == path.Length) break;')
    this.push('if (path[i] == \'.\')')
    this.push('{')
    this.indent++
    this.push('if (++i == path.Length) throw new FormatException();')
    this.indent--
    this.push('}')
    this.push('else if (path[i] != \'[\') throw new FormatException();')
    this.indent--
    this.push('}')
    this.push('return tokens;')
    this.close()
    if (!this.unity && !this.hotEntry) this.emitDotNetJson()
    this.open('public static string 系统平台()')
    this.push('return RuntimeInformation.IsOSPlatform(OSPlatform.Windows) ? "Windows" : "Linux";')
    this.close()
    this.open('public static string 读环境变量(string name)')
    this.push('return Environment.GetEnvironmentVariable(name) ?? "";')
    this.close()
    if (this.unity) this.push('#if !UNITY_WEBGL || UNITY_EDITOR')
    this.open('private static ProcessStartInfo 命令信息(string command, bool capture)')
    this.push('var info = new ProcessStartInfo();')
    this.push('if (RuntimeInformation.IsOSPlatform(OSPlatform.Windows))')
    this.push('{')
    this.indent++
    this.push('info.FileName = "cmd.exe";')
    this.push('info.ArgumentList.Add("/c");')
    this.indent--
    this.push('}')
    this.push('else')
    this.push('{')
    this.indent++
    this.push('info.FileName = "/bin/sh";')
    this.push('info.ArgumentList.Add("-c");')
    this.indent--
    this.push('}')
    this.push('info.ArgumentList.Add(command);')
    this.push('info.UseShellExecute = false;')
    this.push('info.CreateNoWindow = capture;')
    this.push('info.RedirectStandardOutput = capture;')
    this.push('return info;')
    this.close()
    this.open('public static int 运行命令(string command)')
    this.push('try')
    this.push('{')
    this.indent++
    this.push('using var process = Process.Start(命令信息(command, false));')
    this.push('process.WaitForExit();')
    this.push('return process.ExitCode;')
    this.indent--
    this.push('}')
    this.push('catch { return -1; }')
    this.close()
    this.open('public static string 运行命令输出(string command)')
    this.push('try')
    this.push('{')
    this.indent++
    this.push('using var process = Process.Start(命令信息(command, true));')
    this.push('string output = process.StandardOutput.ReadToEnd();')
    this.push('process.WaitForExit();')
    this.push('return output.Replace("\\r\\n", "\\n");')
    this.indent--
    this.push('}')
    this.push('catch { return ""; }')
    this.close()
    if (this.unity) {
      this.push('#else')
      this.open('public static int 运行命令(string command)')
      this.push('throw new NotSupportedException("WebGL 不支持运行命令");')
      this.close()
      this.open('public static string 运行命令输出(string command)')
      this.push('throw new NotSupportedException("WebGL 不支持运行命令输出");')
      this.close()
      this.push('#endif')
    }
    this.open('private static Regex 正则表达式(string pattern)')
    this.push('const string 汉字 = @"[\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uF900-\\uFAFF]";')
    this.push('pattern = pattern.Replace(@"[\\p{Han}]", 汉字).Replace(@"\\p{Han}", 汉字).Replace(@"\\P{Han}", "[^" + 汉字.Substring(1));')
    this.push('pattern = pattern.Replace(@"\\p{Script=Han}", 汉字).Replace(@"\\p{sc=Han}", 汉字).Replace(@"\\P{Script=Han}", "[^" + 汉字.Substring(1)).Replace(@"\\P{sc=Han}", "[^" + 汉字.Substring(1));')
    this.push('pattern = Regex.Replace(pattern, @"\\(\\?P<([A-Za-z_]\\w*)>", "(?<$1>");')
    this.push('var 脚本表 = new Dictionary<string, string> { { "Greek", "IsGreek" }, { "Cyrillic", "IsCyrillic" }, { "Hebrew", "IsHebrew" }, { "Arabic", "IsArabic" }, { "Devanagari", "IsDevanagari" }, { "Hiragana", "IsHiragana" }, { "Katakana", "IsKatakana" }, { "Thai", "IsThai" } };')
    this.push('foreach (var 项 in 脚本表) { pattern = pattern.Replace(@"\\p{Script=" + 项.Key + "}", @"\\p{" + 项.Value + "}").Replace(@"\\p{" + 项.Key + "}", @"\\p{" + 项.Value + "}").Replace(@"\\P{Script=" + 项.Key + "}", @"\\P{" + 项.Value + "}").Replace(@"\\P{" + 项.Key + "}", @"\\P{" + 项.Value + "}"); }')
    this.push('var 点模式 = new System.Text.StringBuilder();')
    this.push('var 转义 = false; var 字符类 = false;')
    this.push('foreach (var 字符 in pattern) {')
    this.push("  if (转义) { 点模式.Append(字符); 转义 = false; continue; }")
    this.push("  if (字符 == '\\\\') { 点模式.Append(字符); 转义 = true; continue; }")
    this.push("  if (字符 == '[') { 字符类 = true; 点模式.Append(字符); continue; }")
    this.push("  if (字符 == ']') { 字符类 = false; 点模式.Append(字符); continue; }")
    this.push('  if (字符 == \'.\' && !字符类) { 点模式.Append("[\\\\s\\\\S]"); continue; }')
    this.push('  点模式.Append(字符);')
    this.push('}')
    this.push('pattern = 点模式.ToString();')
    this.push('try { return new Regex(pattern, RegexOptions.ECMAScript); }')
    this.push('catch (ArgumentException) { return null; }')
    this.close()
    this.open('public static bool 正则匹配(string text, string pattern)')
    this.push('var regex = 正则表达式(pattern);')
    this.push('return regex != null && regex.IsMatch(text);')
    this.close()
    this.open('public static int 正则查找(string text, string pattern)')
    this.push('var regex = 正则表达式(pattern);')
    this.push('if (regex == null) return -1;')
    this.push('var match = regex.Match(text);')
    this.push('if (!match.Success) return -1;')
    this.push('return 码点长度(text.Substring(0, match.Index));')
    this.close()
    this.open('public static List<int> 正则查找全部(string text, string pattern)')
    this.push('var list = new List<int>();')
    this.push('var regex = 正则表达式(pattern);')
    this.push('if (regex == null) return list;')
    this.push('foreach (Match match in regex.Matches(text)) list.Add(码点长度(text.Substring(0, match.Index)));')
    this.push('return list;')
    this.close()
    this.open('public static string 正则取匹配(string text, string pattern)')
    this.push('var regex = 正则表达式(pattern);')
    this.push('if (regex == null) return "";')
    this.push('var match = regex.Match(text);')
    this.push('return match.Success ? match.Value : "";')
    this.close()
    this.open('public static List<string> 正则取匹配全部(string text, string pattern)')
    this.push('var list = new List<string>();')
    this.push('var regex = 正则表达式(pattern);')
    this.push('if (regex == null) return list;')
    this.push('foreach (Match match in regex.Matches(text)) list.Add(match.Value);')
    this.push('return list;')
    this.close()
    this.open('public static List<string> 正则捕获(string text, string pattern)')
    this.push('var list = new List<string>();')
    this.push('var regex = 正则表达式(pattern);')
    this.push('if (regex == null) return list;')
    this.push('var match = regex.Match(text);')
    this.push('if (!match.Success) return list;')
    this.push('list.Add(match.Value);')
    this.push('for (int i = 1; i < match.Groups.Count; i++) list.Add(match.Groups[i].Value);')
    this.push('return list;')
    this.close()
    this.open('public static string 正则转义(string text)')
    this.push('return Regex.Escape(text);')
    this.close()
    this.open('public static List<string> 正则分割(string text, string pattern)')
    this.push('var list = new List<string>();')
    this.push('var regex = 正则表达式(pattern);')
    this.push('if (regex == null) { list.Add(text); return list; }')
    this.push('int last = 0;')
    this.push('foreach (Match match in regex.Matches(text)) { list.Add(text.Substring(last, match.Index - last)); last = match.Index + match.Length; }')
    this.push('list.Add(text.Substring(last));')
    this.push('return list;')
    this.close()
    this.open('public static string 正则替换(string text, string pattern, string replacement)')
    this.push('var regex = 正则表达式(pattern);')
    this.push('if (regex == null) return text;')
    this.push('var match = regex.Match(text);')
    this.push('if (!match.Success) return text;')
    this.push('return text.Substring(0, match.Index) + replacement + text.Substring(match.Index + match.Length);')
    this.close()
    this.open('public static string 正则替换全部(string text, string pattern, string replacement)')
    this.push('var regex = 正则表达式(pattern);')
    this.push('if (regex == null) return text;')
    this.push('return regex.Replace(text, m => replacement);')
    this.close()
    this.open('public static string 显示(object value)')
    this.push('if (value == null) return "空";')
    this.push('if (value is bool flag) return flag ? "真" : "假";')
    this.push('if (value is Enum) return Convert.ToInt64(value).ToString(System.Globalization.CultureInfo.InvariantCulture);')
    this.push('if (value is Csay十进制 dec) return dec.ToString();')
    this.push('if (value is float f) return 格式浮点32(f);')
    this.push('if (value is double d) return 格式浮点(d);')
    this.push('return Convert.ToString(value, System.Globalization.CultureInfo.InvariantCulture) ?? "";')
    this.close()
    this.open('public static T 取可空值<T>(T? value) where T : struct')
    this.push('if (!value.HasValue) throw new InvalidOperationException("可空值为 空");')
    this.push('return value.Value;')
    this.close()
    this.open('public static string 取可空值(string? value)')
    this.push('return value ?? throw new InvalidOperationException("可空值为 空");')
    this.close()
    this.open('public static long 取整数(object value)')
    this.push('if (value == null) return 0;')
    this.push('if (value is Csay十进制 dec) return (long)dec;')
    this.push('if (value is bool flag) return flag ? 1 : 0;')
    this.push('if (value is char code) return code;')
    this.push('if (value is string text) return long.TryParse(text, System.Globalization.NumberStyles.Integer, System.Globalization.CultureInfo.InvariantCulture, out var parsed) ? parsed : double.TryParse(text, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var parsedFloat) ? (long)parsedFloat : 0;')
    this.push('if (value is double d) return (long)d;')
    this.push('if (value is float f) return (long)f;')
    this.push('if (value is decimal m) return (long)m;')
    this.push('return Convert.ToInt64(value, System.Globalization.CultureInfo.InvariantCulture);')
    this.close()
    this.open('public static double 取浮点(object value)')
    this.push('if (value == null) return 0.0;')
    this.push('if (value is Csay十进制 dec) return (double)dec;')
    this.push('if (value is bool flag) return flag ? 1.0 : 0.0;')
    this.push('if (value is char code) return code;')
    this.push('if (value is string text) return double.TryParse(text, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var parsed) ? parsed : 0.0;')
    this.push('return Convert.ToDouble(value, System.Globalization.CultureInfo.InvariantCulture);')
    this.close()
    this.push('public static float 取浮点32(object value) => (float)取浮点(value);')
    this.open('static string 规范指数(string text)')
    this.push('if (text == "-0") return "0";')
    this.push('int pos = text.IndexOf(\'E\');')
    this.push('if (pos < 0) return text;')
    this.push('string mantissa = text.Substring(0, pos);')
    this.push('int exponent = int.Parse(text.Substring(pos + 1), System.Globalization.CultureInfo.InvariantCulture);')
    this.push('string sign = exponent < 0 ? "-" : "+";')
    this.push('return mantissa + "e" + sign + Math.Abs(exponent).ToString(System.Globalization.CultureInfo.InvariantCulture).PadLeft(3, \'0\');')
    this.close()
    this.open('static string 格式浮点(double value)')
    this.push('if (double.IsNaN(value)) return "nan";')
    this.push('if (double.IsInfinity(value)) return value < 0 ? "-inf" : "inf";')
    this.push('return 规范指数(value.ToString("G6", System.Globalization.CultureInfo.InvariantCulture));')
    this.close()
    this.open('static string 格式浮点32(float value)')
    this.push('if (float.IsNaN(value)) return "nan";')
    this.push('if (float.IsInfinity(value)) return value < 0 ? "-inf" : "inf";')
    this.push('return 规范指数(value.ToString("G7", System.Globalization.CultureInfo.InvariantCulture));')
    this.close()
    this.open('public static void 断言(bool 条件, string 消息 = "")')
    this.push('if (!条件) throw new Exception(消息);')
    this.close()
    this.open('public static string 异常信息(Exception 值)')
    this.push('return 值 == null ? "" : 值.Message;')
    this.close()
    this.open('public static string 异常类型(Exception 值)')
    this.push('if (值 == null) return "";')
    this.push('if (值 is IOException) return "文件异常";')
    this.push('if (值 is ArgumentException) return "参数异常";')
    this.push('if (值 is InvalidOperationException) return "状态异常";')
    this.push('if (值 is IndexOutOfRangeException) return "越界异常";')
    this.push('if (值 is FormatException) return "格式异常";')
    this.push('return "异常";')
    this.close()
    this.open('public static bool 异常相等(Exception 甲, Exception 乙)')
    this.push('if (甲 == null || 乙 == null) return 甲 == 乙;')
    this.push('return 甲.GetType() == 乙.GetType() && 甲.Message == 乙.Message;')
    this.close()
    this.open('public static string 询问(string 提示)')
    this.push('Console.Write(提示);')
    this.push('return Console.ReadLine() ?? "";')
    this.close()
    this.open('public static string 格式化(string fmt, List<string> args)')
    this.push('var sb = new System.Text.StringBuilder();')
    this.push('int ai = 0;')
    this.push('for (int i = 0; i < fmt.Length; i++)')
    this.push('{')
    this.indent++
    this.push('char c = fmt[i];')
    this.push('if (c == \'%\' && i + 1 < fmt.Length && fmt[i + 1] == \'%\')')
    this.push('{')
    this.indent++
    this.push('sb.Append(\'%\');')
    this.push('i++;')
    this.indent--
    this.push('}')
    this.push('else if (c == \'%\' && i + 1 < fmt.Length && fmt[i + 1] == \'s\')')
    this.push('{')
    this.indent++
    this.push('if (ai >= args.Count) throw new Exception("格式化参数不足");')
    this.push('sb.Append(args[ai++]);')
    this.push('i++;')
    this.indent--
    this.push('}')
    this.push('else sb.Append(c);')
    this.indent--
    this.push('}')
    this.push('if (ai < args.Count) throw new Exception("格式化参数过多");')
    this.push('return sb.ToString();')
    this.close()
    this.open('public static int 长度(string s)')
    this.push('return 码点长度(s);')
    this.close()
    this.open('public static int 码点长度(string s)')
    this.push('int n = 0;')
    this.push('for (int i = 0; i < s.Length; i++)')
    this.push('{')
    this.indent++
    this.push('if (char.IsHighSurrogate(s[i]) && i + 1 < s.Length && char.IsLowSurrogate(s[i + 1])) i++;')
    this.push('n++;')
    this.indent--
    this.push('}')
    this.push('return n;')
    this.close()
    this.open('public static string 重复文本(string s, int 次数)')
    this.push('var b = new System.Text.StringBuilder();')
    this.push('for (int i = 0; i < 次数; i++) b.Append(s);')
    this.push('return b.ToString();')
    this.close()
    this.open('public static string 填充文本(string s, int 宽度, string 填充)')
    this.push('if (填充.Length == 0) return s;')
    this.push('var b = new System.Text.StringBuilder(s);')
    this.push('while (码点长度(b.ToString()) < 宽度) b.Append(填充);')
    this.push('return b.ToString();')
    this.close()
    this.open('public static int 查找文本(string s, string 子串)')
    this.push('int i = s.IndexOf(子串, StringComparison.Ordinal);')
    this.push('if (i < 0) return -1;')
    this.push('return 码点长度(s.Substring(0, i));')
    this.close()
    this.open('public static List<string> 目录列表(string path)')
    this.push('var list = new List<string>();')
    this.push('if (!Directory.Exists(path)) return list;')
    this.push('foreach (var entry in Directory.GetFileSystemEntries(path))')
    this.push('{')
    this.indent++
    this.push('var name = Path.GetFileName(entry);')
    this.push('if (name == "." || name == "..") continue;')
    this.push('list.Add(name);')
    this.indent--
    this.push('}')
    this.push('list.Sort(StringComparer.Ordinal);')
    this.push('return list;')
    this.close()
    this.open('public static bool 创建目录(string path)')
    this.push('if (Directory.Exists(path) || File.Exists(path)) return false;')
    this.push('try { Directory.CreateDirectory(path); return true; } catch { return false; }')
    this.close()
    this.open('public static bool 删除文件(string path)')
    this.push('if (!File.Exists(path)) return false;')
    this.push('try { File.Delete(path); return true; } catch { return false; }')
    this.close()
    this.open('public static bool 删除目录(string path)')
    this.push('if (!Directory.Exists(path)) return false;')
    this.push('try { Directory.Delete(path, false); return true; } catch { return false; }')
    this.close()
    this.open('public static int 文件大小(string path)')
    this.push('if (!File.Exists(path)) return -1;')
    this.push('try { return (int)new FileInfo(path).Length; } catch { return -1; }')
    this.close()
    this.open('public static bool 写文件(string path, string content)')
    this.push('try { File.WriteAllText(path, content); return true; } catch { return false; }')
    this.close()
    this.open('public static string 当前时间()')
    this.push('return DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss", System.Globalization.CultureInfo.InvariantCulture);')
    this.close()
    this.open('public static string 当前日期()')
    this.push('return DateTime.Now.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);')
    this.close()
    this.open('public static int 时间戳()')
    this.push('return (int)DateTimeOffset.UtcNow.ToUnixTimeSeconds();')
    this.close()
    this.open('public static int 解析时间(string s)')
    this.push('var t = DateTimeOffset.Parse(s, System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AssumeUniversal | System.Globalization.DateTimeStyles.AdjustToUniversal);')
    this.push('return (int)t.ToUnixTimeSeconds();')
    this.close()
    this.open('public static string 格式化时间(int 秒, string 格式, string 时区 = "本地")')
    this.push('DateTimeOffset t;')
    this.push('if (时区.Length == 0 || 时区 == "本地") t = DateTimeOffset.FromUnixTimeSeconds(秒).ToLocalTime();')
    this.push('else if (时区 == "UTC" || 时区 == "Z") t = DateTimeOffset.FromUnixTimeSeconds(秒).ToUniversalTime();')
    this.push('else if (时区 == "Europe/Istanbul") t = DateTimeOffset.FromUnixTimeSeconds(秒).ToOffset(new TimeSpan(3, 0, 0));')
    this.push('else if (时区[0] == \'+\' || 时区[0] == \'-\')')
    this.push('{')
    this.indent++
    this.push('string digits = 时区.Substring(1).Replace(":", "");')
    this.push('int hours = int.Parse(digits.Substring(0, 2), System.Globalization.CultureInfo.InvariantCulture);')
    this.push('int minutes = digits.Length >= 4 ? int.Parse(digits.Substring(2, 2), System.Globalization.CultureInfo.InvariantCulture) : 0;')
    this.push('var offset = new TimeSpan(hours, minutes, 0);')
    this.push('if (时区[0] == \'-\') offset = -offset;')
    this.push('t = DateTimeOffset.FromUnixTimeSeconds(秒).ToOffset(offset);')
    this.indent--
    this.push('}')
    this.push('else')
    this.push('{')
    this.indent++
    this.push('t = TimeZoneInfo.ConvertTime(DateTimeOffset.FromUnixTimeSeconds(秒), TimeZoneInfo.FindSystemTimeZoneById(时区));')
    this.indent--
    this.push('}')
    this.push('var b = new System.Text.StringBuilder();')
    this.push('for (int i = 0; i < 格式.Length; i++)')
    this.push('{')
    this.indent++
    this.push('if (格式[i] != \'%\' || i + 1 >= 格式.Length) { b.Append(格式[i]); continue; }')
    this.push('char c = 格式[++i];')
    this.push('switch (c)')
    this.push('{')
    this.indent++
    this.push(`case 'y': b.Append(t.ToString("yy", System.Globalization.CultureInfo.InvariantCulture)); break;`)
    this.push(`case 'C': b.Append((t.Year / 100).ToString("D2", System.Globalization.CultureInfo.InvariantCulture)); break;`)
    this.push(`case 'e': b.Append(t.Day.ToString(System.Globalization.CultureInfo.InvariantCulture).PadLeft(2)); break;`)
    this.push(`case 'j': b.Append(t.DayOfYear.ToString("D3", System.Globalization.CultureInfo.InvariantCulture)); break;`)
    this.push(`case 'I': b.Append((t.Hour % 12 == 0 ? 12 : t.Hour % 12).ToString("D2", System.Globalization.CultureInfo.InvariantCulture)); break;`)
    this.push(`case 'p': b.Append(t.Hour < 12 ? "AM" : "PM"); break;`)
    this.push(`case 'r': b.Append(t.ToString("hh:mm:ss", System.Globalization.CultureInfo.InvariantCulture)); b.Append(t.Hour < 12 ? " AM" : " PM"); break;`)
    this.push(`case 'A': b.Append(t.ToString("dddd", System.Globalization.CultureInfo.InvariantCulture)); break;`)
    this.push(`case 'a': b.Append(t.ToString("ddd", System.Globalization.CultureInfo.InvariantCulture)); break;`)
    this.push(`case 'B': b.Append(t.ToString("MMMM", System.Globalization.CultureInfo.InvariantCulture)); break;`)
    this.push(`case 'b': case 'h': b.Append(t.ToString("MMM", System.Globalization.CultureInfo.InvariantCulture)); break;`)
    this.push(`case 'z': b.Append(t.ToString("zzz", System.Globalization.CultureInfo.InvariantCulture).Replace(":", "")); break;`)
    this.push(`case 'Z': b.Append(t.Offset == TimeSpan.Zero ? "UTC" : "UTC" + t.ToString("zzz", System.Globalization.CultureInfo.InvariantCulture)); break;`)
    this.push(`case 'F': b.Append(t.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture)); break;`)
    this.push(`case 'T': b.Append(t.ToString("HH:mm:ss", System.Globalization.CultureInfo.InvariantCulture)); break;`)
    this.push(`case 'R': b.Append(t.ToString("HH:mm", System.Globalization.CultureInfo.InvariantCulture)); break;`)
    this.push(`case 'D': case 'x': b.Append(t.ToString("MM/dd/yy", System.Globalization.CultureInfo.InvariantCulture)); break;`)
    this.push(`case 'X': b.Append(t.ToString("HH:mm:ss", System.Globalization.CultureInfo.InvariantCulture)); break;`)
    this.push(`case 'c': b.Append(t.ToString("ddd MMM ", System.Globalization.CultureInfo.InvariantCulture)); b.Append(t.Day.ToString(System.Globalization.CultureInfo.InvariantCulture).PadLeft(2)); b.Append(t.ToString(" HH:mm:ss yyyy", System.Globalization.CultureInfo.InvariantCulture)); break;`)
    this.push(`case 'U': b.Append(((t.DayOfYear - 1 + 7 - (int)t.DayOfWeek) / 7).ToString("D2", System.Globalization.CultureInfo.InvariantCulture)); break;`)
    this.push(`case 'W': b.Append(((t.DayOfYear - 1 + 7 - ((int)t.DayOfWeek + 6) % 7) / 7).ToString("D2", System.Globalization.CultureInfo.InvariantCulture)); break;`)
    this.push(`case 'u': b.Append((((int)t.DayOfWeek + 6) % 7 + 1).ToString(System.Globalization.CultureInfo.InvariantCulture)); break;`)
    this.push(`case 'w': b.Append(((int)t.DayOfWeek).ToString(System.Globalization.CultureInfo.InvariantCulture)); break;`)
    this.push(`case 'G': b.Append(System.Globalization.ISOWeek.GetYear(t.DateTime).ToString("D4", System.Globalization.CultureInfo.InvariantCulture)); break;`)
    this.push(`case 'g': b.Append((System.Globalization.ISOWeek.GetYear(t.DateTime) % 100).ToString("D2", System.Globalization.CultureInfo.InvariantCulture)); break;`)
    this.push(`case 'V': b.Append(System.Globalization.ISOWeek.GetWeekOfYear(t.DateTime).ToString("D2", System.Globalization.CultureInfo.InvariantCulture)); break;`)
    this.push(`case 's': b.Append(t.ToUnixTimeSeconds().ToString(System.Globalization.CultureInfo.InvariantCulture)); break;`)
    this.push(`case 'n': b.Append((char)10); break;`)
    this.push(`case 't': b.Append((char)9); break;`)
    this.push('case \'Y\': b.Append(t.ToString("yyyy", System.Globalization.CultureInfo.InvariantCulture)); break;')
    this.push('case \'m\': b.Append(t.ToString("MM", System.Globalization.CultureInfo.InvariantCulture)); break;')
    this.push('case \'d\': b.Append(t.ToString("dd", System.Globalization.CultureInfo.InvariantCulture)); break;')
    this.push('case \'H\': b.Append(t.ToString("HH", System.Globalization.CultureInfo.InvariantCulture)); break;')
    this.push('case \'M\': b.Append(t.ToString("mm", System.Globalization.CultureInfo.InvariantCulture)); break;')
    this.push('case \'S\': b.Append(t.ToString("ss", System.Globalization.CultureInfo.InvariantCulture)); break;')
    this.push('case \'%\': b.Append(\'%\'); break;')
    this.push('default: b.Append(\'%\'); b.Append(c); break;')
    this.indent--
    this.push('}')
    this.indent--
    this.push('}')
    this.push('return b.ToString();')
    this.close()
    this.open('public static string 本地化时间(int 秒, string 风格)')
    this.push('var t = DateTimeOffset.FromUnixTimeSeconds(秒).ToLocalTime();')
    this.push('var zh = System.Globalization.CultureInfo.GetCultureInfo("zh-CN");')
    this.push('switch (风格)')
    this.push('{')
    this.indent++
    this.push('case "短": return t.ToString("yyyy/MM/dd", zh);')
    this.push('case "时间": return t.ToString("HH:mm:ss", zh);')
    this.push('case "星期": return t.ToString("dddd", zh);')
    this.push('case "英文": return t.ToString("dddd, MMMM dd, yyyy HH:mm:ss", System.Globalization.CultureInfo.GetCultureInfo("en-US"));')
    this.push('default: return t.ToString("yyyy年MM月dd日 dddd HH:mm:ss", zh);')
    this.indent--
    this.push('}')
    this.close()
    this.open('public static int 长度<T>(ICollection<T> c)')
    this.push('return c == null ? 0 : c.Count;')
    this.close()
    this.open('public static int 数量<T>(ICollection<T> c)')
    this.push('return c == null ? 0 : c.Count;')
    this.close()
    this.close()
    this.push('')
    if (!this.unity) {
      this.open('public static class 随机运行时')
      this.push('private static System.Random _随机 = new System.Random();')
      this.open('public static int 随机整数(int 最小, int 最大)')
      this.push('return _随机.Next(最小, 最大 + 1);')
      this.close()
      this.open('public static double 随机小数()')
      this.push('return _随机.NextDouble();')
      this.close()
      this.open('public static void 随机种子(int 种子)')
      this.push('_随机 = new System.Random(种子);')
      this.close()
      this.close()
      this.push('')
    }
    if (this.unity) {
      this.push('#if UNITY_6000_6_OR_NEWER || UNITY_7000_0_OR_NEWER')
      this.push('[global::Unity.Scripting.LifecycleManagement.AutoStaticsCleanup]')
      this.push('#endif')
      this.open('public static partial class Unity运行时')
      this.emitUnityVersionedMembers()
      this.emitUnityPhysicsMembers()
      this.push('public static float 取宽高比(Camera 相机) => 相机.aspect;')
      this.open('public static int 随机整数(int 最小, int 最大)')
      this.push('return UnityEngine.Random.Range(Math.Min(最小, 最大), Math.Max(最小, 最大) + 1);')
      this.close()
      this.open('public static void 随机种子(int 种子)')
      this.push('UnityEngine.Random.InitState(种子);')
      this.close()
      this.open('public static double 取混合器音量(UnityEngine.Audio.AudioMixer 混合器, string 名称)')
      this.push('混合器.GetFloat(名称, out float 值);')
      this.push('return 值;')
      this.close()
      this.open('public static bool 射线检测(Vector3 起点, Vector3 方向, double 距离)')
      this.push('return Physics.Raycast(起点, 方向, (float)距离);')
      this.close()
      this.open('public static bool 球体投射(Vector3 起点, double 半径, Vector3 方向, double 距离)')
      this.push('return Physics.SphereCast(起点, (float)半径, 方向, out RaycastHit 命中, (float)距离);')
      this.close()
      this.open('public static List<RaycastHit> 球体投射全部(Vector3 起点, double 半径, Vector3 方向, double 距离)')
      this.push('return new List<RaycastHit>(Physics.SphereCastAll(起点, (float)半径, 方向, (float)距离));')
      this.close()
      this.open('public static bool 盒体投射(Vector3 中心, Vector3 半尺寸, Vector3 方向, Quaternion 旋转, double 距离)')
      this.push('return Physics.BoxCast(中心, 半尺寸, 方向, out RaycastHit 命中, 旋转, (float)距离);')
      this.close()
      this.open('public static List<RaycastHit> 盒体投射全部(Vector3 中心, Vector3 半尺寸, Vector3 方向, Quaternion 旋转, double 距离)')
      this.push('return new List<RaycastHit>(Physics.BoxCastAll(中心, 半尺寸, 方向, 旋转, (float)距离));')
      this.close()
      this.open('public static bool 胶囊投射(Vector3 起点, Vector3 终点, double 半径, Vector3 方向, double 距离)')
      this.push('return Physics.CapsuleCast(起点, 终点, (float)半径, 方向, out RaycastHit 命中, (float)距离);')
      this.close()
      this.open('public static List<RaycastHit> 胶囊投射全部(Vector3 起点, Vector3 终点, double 半径, Vector3 方向, double 距离)')
      this.push('return new List<RaycastHit>(Physics.CapsuleCastAll(起点, 终点, (float)半径, 方向, (float)距离));')
      this.close()
      this.open('public static bool 球体投射遮罩(Vector3 起点, double 半径, Vector3 方向, double 距离, int 遮罩)')
      this.push('return Physics.SphereCast(起点, (float)半径, 方向, out RaycastHit 命中, (float)距离, 遮罩);')
      this.close()
      this.open('public static List<RaycastHit> 球体投射全部遮罩(Vector3 起点, double 半径, Vector3 方向, double 距离, int 遮罩)')
      this.push('return new List<RaycastHit>(Physics.SphereCastAll(起点, (float)半径, 方向, (float)距离, 遮罩));')
      this.close()
      this.open('public static bool 盒体投射遮罩(Vector3 中心, Vector3 半尺寸, Vector3 方向, Quaternion 旋转, double 距离, int 遮罩)')
      this.push('return Physics.BoxCast(中心, 半尺寸, 方向, out RaycastHit 命中, 旋转, (float)距离, 遮罩);')
      this.close()
      this.open('public static List<RaycastHit> 盒体投射全部遮罩(Vector3 中心, Vector3 半尺寸, Vector3 方向, Quaternion 旋转, double 距离, int 遮罩)')
      this.push('return new List<RaycastHit>(Physics.BoxCastAll(中心, 半尺寸, 方向, 旋转, (float)距离, 遮罩));')
      this.close()
      this.open('public static bool 胶囊投射遮罩(Vector3 起点, Vector3 终点, double 半径, Vector3 方向, double 距离, int 遮罩)')
      this.push('return Physics.CapsuleCast(起点, 终点, (float)半径, 方向, out RaycastHit 命中, (float)距离, 遮罩);')
      this.close()
      this.open('public static List<RaycastHit> 胶囊投射全部遮罩(Vector3 起点, Vector3 终点, double 半径, Vector3 方向, double 距离, int 遮罩)')
      this.push('return new List<RaycastHit>(Physics.CapsuleCastAll(起点, 终点, (float)半径, 方向, (float)距离, 遮罩));')
      this.close()
      this.open('public static bool 射线检测遮罩(Vector3 起点, Vector3 方向, double 距离, int 遮罩)')
      this.push('return Physics.Raycast(起点, 方向, (float)距离, 遮罩);')
      this.close()
      this.open('public static List<RaycastHit> 射线检测全部遮罩(Vector3 起点, Vector3 方向, double 距离, int 遮罩)')
      this.push('return new List<RaycastHit>(Physics.RaycastAll(起点, 方向, (float)距离, 遮罩));')
      this.close()
      this.open('public static Vector3 射线命中点(Vector3 起点, Vector3 方向, double 距离)')
      this.push('return Physics.Raycast(起点, 方向, out RaycastHit 命中, (float)距离) ? 命中.point : 起点;')
      this.close()
      this.open('public static double 射线命中距离(Vector3 起点, Vector3 方向, double 距离)')
      this.push('return Physics.Raycast(起点, 方向, out RaycastHit 命中, (float)距离) ? 命中.distance : 0;')
      this.close()
      this.open('public static Vector3 射线命中法线(Vector3 起点, Vector3 方向, double 距离)')
      this.push('return Physics.Raycast(起点, 方向, out RaycastHit 命中, (float)距离) ? 命中.normal : Vector3.zero;')
      this.close()
      this.open('public static GameObject 射线命中对象(Vector3 起点, Vector3 方向, double 距离)')
      this.push('return Physics.Raycast(起点, 方向, out RaycastHit 命中, (float)距离) ? 命中.collider.gameObject : null;')
      this.close()
      this.open('public static int 球体检测(Vector3 中心, double 半径)')
      this.push('return Physics.OverlapSphere(中心, (float)半径).Length;')
      this.close()
      this.open('public static bool 射线检测2D(Vector2 起点, Vector2 方向, double 距离)')
      this.push('return Physics2D.Raycast(起点, 方向, (float)距离).collider != null;')
      this.close()
      this.open('public static bool 射线检测2D遮罩(Vector2 起点, Vector2 方向, double 距离, int 遮罩)')
      this.push('return Physics2D.Raycast(起点, 方向, (float)距离, 遮罩).collider != null;')
      this.close()
      this.open('public static List<RaycastHit2D> 射线检测2D全部遮罩(Vector2 起点, Vector2 方向, double 距离, int 遮罩)')
      this.push('return new List<RaycastHit2D>(Physics2D.RaycastAll(起点, 方向, (float)距离, 遮罩));')
      this.close()
      this.open('public static Vector2 射线命中2D点(Vector2 起点, Vector2 方向, double 距离)')
      this.push('var 命中 = Physics2D.Raycast(起点, 方向, (float)距离);')
      this.push('return 命中.collider != null ? 命中.point : 起点;')
      this.close()
      this.open('public static double 射线命中2D距离(Vector2 起点, Vector2 方向, double 距离)')
      this.push('var 命中 = Physics2D.Raycast(起点, 方向, (float)距离);')
      this.push('return 命中.collider != null ? 命中.distance : 0;')
      this.close()
      this.open('public static Vector2 射线命中2D法线(Vector2 起点, Vector2 方向, double 距离)')
      this.push('var 命中 = Physics2D.Raycast(起点, 方向, (float)距离);')
      this.push('return 命中.collider != null ? 命中.normal : Vector2.zero;')
      this.close()
      this.open('public static GameObject 射线命中2D对象(Vector2 起点, Vector2 方向, double 距离)')
      this.push('var 命中 = Physics2D.Raycast(起点, 方向, (float)距离);')
      this.push('return 命中.collider != null ? 命中.collider.gameObject : null;')
      this.close()
      this.open('public static List<Collider2D> 重叠圆2D(Vector2 中心, double 半径)')
      this.push('return new List<Collider2D>(Physics2D.OverlapCircleAll(中心, (float)半径));')
      this.close()
      if (this.unityUi) this.emitUnityUiMethods()
      this.open('public static void 设材质槽(UnityEngine.Renderer 渲染器, int 索引, UnityEngine.Material 材质)')
      this.push('var 数组 = 渲染器.sharedMaterials;')
      this.push('数组[索引] = 材质;')
      this.push('渲染器.sharedMaterials = 数组;')
      this.close()
      this.open('public static List<UnityEngine.Vector3> 取网格顶点(UnityEngine.Mesh 网格)')
      this.push('return new List<UnityEngine.Vector3>(网格.vertices);')
      this.close()
      this.open('public static void 设网格顶点(UnityEngine.Mesh 网格, List<UnityEngine.Vector3> 值)')
      this.push('网格.vertices = 值.ToArray();')
      this.close()
      this.open('public static List<int> 取网格三角形(UnityEngine.Mesh 网格)')
      this.push('return new List<int>(网格.triangles);')
      this.close()
      this.open('public static void 设网格三角形(UnityEngine.Mesh 网格, List<int> 值)')
      this.push('网格.triangles = 值.ToArray();')
      this.close()
      this.open('public static List<UnityEngine.Vector2> 取网格UV(UnityEngine.Mesh 网格)')
      this.push('return new List<UnityEngine.Vector2>(网格.uv);')
      this.close()
      this.open('public static void 设网格UV(UnityEngine.Mesh 网格, List<UnityEngine.Vector2> 值)')
      this.push('网格.uv = 值.ToArray();')
      this.close()
      this.open('public static List<UnityEngine.Color> 取网格颜色(UnityEngine.Mesh 网格)')
      this.push('return new List<UnityEngine.Color>(网格.colors);')
      this.close()
      this.open('public static void 设网格颜色(UnityEngine.Mesh 网格, List<UnityEngine.Color> 值)')
      this.push('网格.colors = 值.ToArray();')
      this.close()
      this.open('public static List<UnityEngine.Vector3> 取网格法线(UnityEngine.Mesh 网格)')
      this.push('return new List<UnityEngine.Vector3>(网格.normals);')
      this.close()
      this.open('public static void 设网格法线(UnityEngine.Mesh 网格, List<UnityEngine.Vector3> 值)')
      this.push('网格.normals = 值.ToArray();')
      this.close()
      this.open('public static List<UnityEngine.Vector4> 取网格切线(UnityEngine.Mesh 网格)')
      this.push('return new List<UnityEngine.Vector4>(网格.tangents);')
      this.close()
      this.open('public static void 设网格切线(UnityEngine.Mesh 网格, List<UnityEngine.Vector4> 值)')
      this.push('网格.tangents = 值.ToArray();')
      this.close()
      this.open('public static List<int> 取网格子网格三角形(UnityEngine.Mesh 网格, int 子网格)')
      this.push('return new List<int>(网格.GetTriangles(子网格));')
      this.close()
      this.open('public static void 设网格子网格三角形(UnityEngine.Mesh 网格, int 子网格, List<int> 值)')
      this.push('网格.SetTriangles(值, 子网格);')
      this.close()
      this.open('public static List<UnityEngine.Vector2> 取边点(UnityEngine.EdgeCollider2D 体)')
      this.push('return new List<UnityEngine.Vector2>(体.points);')
      this.close()
      this.open('public static void 设边点(UnityEngine.EdgeCollider2D 体, List<UnityEngine.Vector2> 值)')
      this.push('体.points = 值.ToArray();')
      this.close()
      this.open('public static UnityEngine.Vector2 取边点索引(UnityEngine.EdgeCollider2D 体, int 索引)')
      this.push('return 体.points[索引];')
      this.close()
      this.open('public static void 设边点索引(UnityEngine.EdgeCollider2D 体, int 索引, UnityEngine.Vector2 值)')
      this.push('var 点 = 体.points;')
      this.push('点[索引] = 值;')
      this.push('体.points = 点;')
      this.close()
      this.open('public static List<UnityEngine.Vector2> 取多边形点(UnityEngine.PolygonCollider2D 体, int 路径)')
      this.push('return new List<UnityEngine.Vector2>(体.GetPath(路径));')
      this.close()
      this.open('public static void 设多边形点(UnityEngine.PolygonCollider2D 体, int 路径, List<UnityEngine.Vector2> 值)')
      this.push('体.SetPath(路径, 值.ToArray());')
      this.close()
      this.open('public static List<UnityEngine.Color> 取纹理像素(UnityEngine.Texture2D 纹理)')
      this.push('return new List<UnityEngine.Color>(纹理.GetPixels());')
      this.close()
      this.open('public static void 设纹理像素(UnityEngine.Texture2D 纹理, List<UnityEngine.Color> 值)')
      this.push('纹理.SetPixels(值.ToArray());')
      this.close()
      this.open('public static void 设高度图点(UnityEngine.TerrainData 数据, int x, int z, double 值)')
      this.push('var 高度范围 = 数据.size.y;')
      this.push('if (!(高度范围 > 0 && 值 >= 0 && 值 <= 高度范围)) throw new ArgumentOutOfRangeException(nameof(值), "高度必须在 0 到地形高度之间");')
      this.push('数据.SetHeights(x, z, new float[,] { { (float)(值 / 高度范围) } });')
      this.close()
      this.open('public static List<float> 取地形高度图(UnityEngine.TerrainData 数据)')
      this.push('int 分辨率 = 数据.heightmapResolution;')
      this.push('var 高度 = 数据.GetHeights(0, 0, 分辨率, 分辨率);')
      this.push('var 结果 = new List<float>(分辨率 * 分辨率);')
      this.push('for (int z = 0; z < 分辨率; z++)')
      this.push('    for (int x = 0; x < 分辨率; x++)')
      this.push('        结果.Add(高度[z, x]);')
      this.push('return 结果;')
      this.close()
      this.open('public static void 设地形高度图(UnityEngine.TerrainData 数据, List<float> 值)')
      this.push('int 分辨率 = 数据.heightmapResolution;')
      this.push('if (值.Count != 分辨率 * 分辨率) throw new ArgumentException("高度图数据数量必须等于高度图分辨率的平方");')
      this.push('var 高度 = new float[分辨率, 分辨率];')
      this.push('for (int z = 0; z < 分辨率; z++)')
      this.push('    for (int x = 0; x < 分辨率; x++)')
      this.push('        高度[z, x] = (float)值[z * 分辨率 + x];')
      this.push('数据.SetHeights(0, 0, 高度);')
      this.close()
      this.open('public static List<UnityEngine.Vector3> 取导航路径(UnityEngine.AI.NavMeshAgent 代理)')
      this.push('return new List<UnityEngine.Vector3>(代理.path.corners);')
      this.close()
      this.open('public static bool 导航可采样(UnityEngine.Vector3 位置, double 最大距离)')
      this.push('return UnityEngine.AI.NavMesh.SamplePosition(位置, out _, (float)最大距离, UnityEngine.AI.NavMesh.AllAreas);')
      this.close()
      this.open('public static UnityEngine.Vector3 取导航采样点(UnityEngine.Vector3 位置, double 最大距离)')
      this.push('return UnityEngine.AI.NavMesh.SamplePosition(位置, out var 命中, (float)最大距离, UnityEngine.AI.NavMesh.AllAreas) ? 命中.position : 位置;')
      this.close()
      this.open('public static bool 导航射线检测(UnityEngine.Vector3 源, UnityEngine.Vector3 目标)')
      this.push('return UnityEngine.AI.NavMesh.Raycast(源, 目标, out _, UnityEngine.AI.NavMesh.AllAreas);')
      this.close()
      this.open('public static UnityEngine.Vector3 取导航射线目标(UnityEngine.Vector3 源, UnityEngine.Vector3 目标)')
      this.push('return UnityEngine.AI.NavMesh.Raycast(源, 目标, out var 命中, UnityEngine.AI.NavMesh.AllAreas) ? 命中.position : 目标;')
      this.close()
      this.open('public static int 取导航网格三角数量()')
      this.push('return UnityEngine.AI.NavMesh.CalculateTriangulation().indices.Length / 3;')
      this.close()
      this.open('public static float 取轮悬挂弹簧(UnityEngine.WheelCollider 轮)')
      this.push('return 轮.suspensionSpring.spring;')
      this.close()
      this.open('public static void 设轮悬挂弹簧(UnityEngine.WheelCollider 轮, float 值)')
      this.push('var 弹簧 = 轮.suspensionSpring;')
      this.push('弹簧.spring = 值;')
      this.push('轮.suspensionSpring = 弹簧;')
      this.close()
      this.open('public static float 取轮悬挂阻尼(UnityEngine.WheelCollider 轮)')
      this.push('return 轮.suspensionSpring.damper;')
      this.close()
      this.open('public static void 设轮悬挂阻尼(UnityEngine.WheelCollider 轮, float 值)')
      this.push('var 弹簧 = 轮.suspensionSpring;')
      this.push('弹簧.damper = 值;')
      this.push('轮.suspensionSpring = 弹簧;')
      this.close()
      this.open('public static float 取轮悬挂目标位置(UnityEngine.WheelCollider 轮)')
      this.push('return 轮.suspensionSpring.targetPosition;')
      this.close()
      this.open('public static void 设轮悬挂目标位置(UnityEngine.WheelCollider 轮, float 值)')
      this.push('var 弹簧 = 轮.suspensionSpring;')
      this.push('弹簧.targetPosition = 值;')
      this.push('轮.suspensionSpring = 弹簧;')
      this.close()
      this.open('public static float 取轮前进摩擦刚度(UnityEngine.WheelCollider 轮)')
      this.push('return 轮.forwardFriction.stiffness;')
      this.close()
      this.open('public static void 设轮前进摩擦刚度(UnityEngine.WheelCollider 轮, float 值)')
      this.push('var 曲线 = 轮.forwardFriction;')
      this.push('曲线.stiffness = 值;')
      this.push('轮.forwardFriction = 曲线;')
      this.close()
      this.open('public static float 取轮侧向摩擦刚度(UnityEngine.WheelCollider 轮)')
      this.push('return 轮.sidewaysFriction.stiffness;')
      this.close()
      this.open('public static void 设轮侧向摩擦刚度(UnityEngine.WheelCollider 轮, float 值)')
      this.push('var 曲线 = 轮.sidewaysFriction;')
      this.push('曲线.stiffness = 值;')
      this.push('轮.sidewaysFriction = 曲线;')
      this.close()
      this.open('public static UnityEngine.Vector3 取车轮世界位置(UnityEngine.WheelCollider 轮)')
      this.push('轮.GetWorldPose(out var 位置, out _);')
      this.push('return 位置;')
      this.close()
      this.open('public static UnityEngine.Quaternion 取车轮世界旋转(UnityEngine.WheelCollider 轮)')
      this.push('轮.GetWorldPose(out _, out var 旋转);')
      this.push('return 旋转;')
      this.close()
      this.open('public static bool 取粒子发射(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.emission.enabled;')
      this.close()
      this.open('public static void 设粒子发射(UnityEngine.ParticleSystem 系统, bool 值)')
      this.push('var 发射 = 系统.emission;')
      this.push('发射.enabled = 值;')
      this.close()
      this.open('public static bool 取粒子循环(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.main.loop;')
      this.close()
      this.open('public static void 设粒子循环(UnityEngine.ParticleSystem 系统, bool 值)')
      this.push('var 主 = 系统.main;')
      this.push('主.loop = 值;')
      this.close()
      this.open('public static double 取粒子启动速度(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.main.startSpeed.constant;')
      this.close()
      this.open('public static void 设粒子启动速度(UnityEngine.ParticleSystem 系统, double 值)')
      this.push('var 主 = 系统.main;')
      this.push('主.startSpeed = (float)值;')
      this.close()
      this.open('public static double 取粒子启动寿命(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.main.startLifetime.constant;')
      this.close()
      this.open('public static void 设粒子启动寿命(UnityEngine.ParticleSystem 系统, double 值)')
      this.push('var 主 = 系统.main;')
      this.push('主.startLifetime = (float)值;')
      this.close()
      this.open('public static double 取粒子启动大小(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.main.startSize.constant;')
      this.close()
      this.open('public static void 设粒子启动大小(UnityEngine.ParticleSystem 系统, double 值)')
      this.push('var 主 = 系统.main;')
      this.push('主.startSize = (float)值;')
      this.close()
      this.open('public static double 取粒子重力影响(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.main.gravityModifier.constant;')
      this.close()
      this.open('public static void 设粒子重力影响(UnityEngine.ParticleSystem 系统, double 值)')
      this.push('var 主 = 系统.main;')
      this.push('主.gravityModifier = (float)值;')
      this.close()
      this.open('public static int 取粒子最大数量(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.main.maxParticles;')
      this.close()
      this.open('public static void 设粒子最大数量(UnityEngine.ParticleSystem 系统, int 值)')
      this.push('var 主 = 系统.main;')
      this.push('主.maxParticles = 值;')
      this.close()
      this.open('public static UnityEngine.ParticleSystemSimulationSpace 取粒子模拟空间(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.main.simulationSpace;')
      this.close()
      this.open('public static void 设粒子模拟空间(UnityEngine.ParticleSystem 系统, UnityEngine.ParticleSystemSimulationSpace 值)')
      this.push('var 主 = 系统.main;')
      this.push('主.simulationSpace = 值;')
      this.close()
      this.open('public static UnityEngine.ParticleSystemScalingMode 取粒子缩放模式(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.main.scalingMode;')
      this.close()
      this.open('public static void 设粒子缩放模式(UnityEngine.ParticleSystem 系统, UnityEngine.ParticleSystemScalingMode 值)')
      this.push('var 主 = 系统.main;')
      this.push('主.scalingMode = 值;')
      this.close()
      this.open('public static bool 取粒子唤醒播放(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.main.playOnAwake;')
      this.close()
      this.open('public static void 设粒子唤醒播放(UnityEngine.ParticleSystem 系统, bool 值)')
      this.push('var 主 = 系统.main;')
      this.push('主.playOnAwake = 值;')
      this.close()
      this.open('public static double 取粒子发射速率(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.emission.rateOverTime.constant;')
      this.close()
      this.open('public static void 设粒子发射速率(UnityEngine.ParticleSystem 系统, double 值)')
      this.push('var 发射 = 系统.emission;')
      this.push('发射.rateOverTime = new UnityEngine.ParticleSystem.MinMaxCurve((float)值);')
      this.close()
      this.open('public static double 取粒子发射距离速率(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.emission.rateOverDistance.constant;')
      this.close()
      this.open('public static void 设粒子发射距离速率(UnityEngine.ParticleSystem 系统, double 值)')
      this.push('var 发射 = 系统.emission;')
      this.push('发射.rateOverDistance = new UnityEngine.ParticleSystem.MinMaxCurve((float)值);')
      this.close()
      this.open('public static double 取粒子启动旋转(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.main.startRotation.constant;')
      this.close()
      this.open('public static void 设粒子启动旋转(UnityEngine.ParticleSystem 系统, double 值)')
      this.push('var 主 = 系统.main;')
      this.push('主.startRotation = new UnityEngine.ParticleSystem.MinMaxCurve((float)值);')
      this.close()
      this.open('public static double 取粒子启动延迟(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.main.startDelay.constant;')
      this.close()
      this.open('public static void 设粒子启动延迟(UnityEngine.ParticleSystem 系统, double 值)')
      this.push('var 主 = 系统.main;')
      this.push('主.startDelay = new UnityEngine.ParticleSystem.MinMaxCurve((float)值);')
      this.close()
      this.open('public static bool 取粒子预热(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.main.prewarm;')
      this.close()
      this.open('public static void 设粒子预热(UnityEngine.ParticleSystem 系统, bool 值)')
      this.push('var 主 = 系统.main;')
      this.push('主.prewarm = 值;')
      this.close()
      this.open('public static double 取粒子模拟速度(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.main.simulationSpeed;')
      this.close()
      this.open('public static void 设粒子模拟速度(UnityEngine.ParticleSystem 系统, double 值)')
      this.push('var 主 = 系统.main;')
      this.push('主.simulationSpeed = (float)值;')
      this.close()
      this.open('public static double 取粒子持续时间(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.main.duration;')
      this.close()
      this.open('public static bool 取粒子自动随机种子(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.useAutoRandomSeed;')
      this.close()
      this.open('public static void 设粒子自动随机种子(UnityEngine.ParticleSystem 系统, bool 值)')
      this.push('系统.useAutoRandomSeed = 值;')
      this.close()
      this.open('public static int 取粒子随机种子(UnityEngine.ParticleSystem 系统)')
      this.push('return (int)系统.randomSeed;')
      this.close()
      this.open('public static void 设粒子随机种子(UnityEngine.ParticleSystem 系统, int 值)')
      this.push('系统.randomSeed = (uint)值;')
      this.close()
      this.open('public static UnityEngine.ParticleSystemStopAction 取粒子停止动作(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.main.stopAction;')
      this.close()
      this.open('public static void 设粒子停止动作(UnityEngine.ParticleSystem 系统, UnityEngine.ParticleSystemStopAction 值)')
      this.push('var 主 = 系统.main;')
      this.push('主.stopAction = 值;')
      this.close()
      this.open('public static UnityEngine.ParticleSystemCullingMode 取粒子剔除模式(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.main.cullingMode;')
      this.close()
      this.open('public static void 设粒子剔除模式(UnityEngine.ParticleSystem 系统, UnityEngine.ParticleSystemCullingMode 值)')
      this.push('var 主 = 系统.main;')
      this.push('主.cullingMode = 值;')
      this.close()
      this.open('public static UnityEngine.Color 取粒子启动颜色(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.main.startColor.color;')
      this.close()
      this.open('public static void 设粒子启动颜色(UnityEngine.ParticleSystem 系统, UnityEngine.Color 值)')
      this.push('var 主 = 系统.main;')
      this.push('主.startColor = new UnityEngine.ParticleSystem.MinMaxGradient(值);')
      this.close()
      this.open('public static UnityEngine.ParticleSystemShapeType 取粒子形状(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.shape.shapeType;')
      this.close()
      this.open('public static void 设粒子形状(UnityEngine.ParticleSystem 系统, UnityEngine.ParticleSystemShapeType 值)')
      this.push('var 形状 = 系统.shape;')
      this.push('形状.shapeType = 值;')
      this.close()
      this.open('public static double 取粒子形状半径(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.shape.radius;')
      this.close()
      this.open('public static void 设粒子形状半径(UnityEngine.ParticleSystem 系统, double 值)')
      this.push('var 形状 = 系统.shape;')
      this.push('形状.radius = (float)值;')
      this.close()
      this.open('public static double 取粒子形状角度(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.shape.angle;')
      this.close()
      this.open('public static void 设粒子形状角度(UnityEngine.ParticleSystem 系统, double 值)')
      this.push('var 形状 = 系统.shape;')
      this.push('形状.angle = (float)值;')
      this.close()
      this.open('public static bool 取粒子颜色随寿命(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.colorOverLifetime.enabled;')
      this.close()
      this.open('public static void 设粒子颜色随寿命(UnityEngine.ParticleSystem 系统, bool 值)')
      this.push('var 模 = 系统.colorOverLifetime;')
      this.push('模.enabled = 值;')
      this.close()
      this.open('public static UnityEngine.Gradient 取粒子颜色渐变(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.colorOverLifetime.color.gradient;')
      this.close()
      this.open('public static void 设粒子颜色渐变(UnityEngine.ParticleSystem 系统, UnityEngine.Gradient 值)')
      this.push('var 模 = 系统.colorOverLifetime;')
      this.push('模.color = new UnityEngine.ParticleSystem.MinMaxGradient(值);')
      this.close()
      this.open('public static bool 取粒子大小随寿命(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.sizeOverLifetime.enabled;')
      this.close()
      this.open('public static void 设粒子大小随寿命(UnityEngine.ParticleSystem 系统, bool 值)')
      this.push('var 模 = 系统.sizeOverLifetime;')
      this.push('模.enabled = 值;')
      this.close()
      this.open('public static UnityEngine.AnimationCurve 取粒子大小曲线(UnityEngine.ParticleSystem 系统)')
      this.push('return 系统.sizeOverLifetime.size.curve;')
      this.close()
      this.open('public static 关节驱动 取可配置关节驱动(UnityEngine.ConfigurableJoint 关节, int 项)')
      this.push('switch (项)')
      this.push('{')
      this.indent++
      this.push('case 0: return new 关节驱动(关节.angularXDrive.positionSpring, 关节.angularXDrive.positionDamper, 关节.angularXDrive.maximumForce);')
      this.push('case 1: return new 关节驱动(关节.angularYZDrive.positionSpring, 关节.angularYZDrive.positionDamper, 关节.angularYZDrive.maximumForce);')
      this.push('case 2: return new 关节驱动(关节.slerpDrive.positionSpring, 关节.slerpDrive.positionDamper, 关节.slerpDrive.maximumForce);')
      this.push('default: return new 关节驱动(0f, 0f, 0f);')
      this.indent--
      this.push('}')
      this.close()
      this.open('public static void 设可配置关节驱动(UnityEngine.ConfigurableJoint 关节, int 项, 关节驱动 值)')
      this.push('switch (项)')
      this.push('{')
      this.indent++
      this.push('case 0: { var 驱动 = 关节.angularXDrive; 驱动.positionSpring = 值.弹簧; 驱动.positionDamper = 值.阻尼; 驱动.maximumForce = 值.最大力; 关节.angularXDrive = 驱动; break; }')
      this.push('case 1: { var 驱动 = 关节.angularYZDrive; 驱动.positionSpring = 值.弹簧; 驱动.positionDamper = 值.阻尼; 驱动.maximumForce = 值.最大力; 关节.angularYZDrive = 驱动; break; }')
      this.push('case 2: { var 驱动 = 关节.slerpDrive; 驱动.positionSpring = 值.弹簧; 驱动.positionDamper = 值.阻尼; 驱动.maximumForce = 值.最大力; 关节.slerpDrive = 驱动; break; }')
      this.push('default: break;')
      this.indent--
      this.push('}')
      this.close()
      this.open('public static 关节体驱动 取关节体驱动(UnityEngine.ArticulationBody 体, int 轴)')
      this.push('var 驱动 = 轴 == 0 ? 体.xDrive : 轴 == 1 ? 体.yDrive : 体.zDrive;')
      this.push('return new 关节体驱动(驱动.stiffness, 驱动.damping, 驱动.forceLimit, 驱动.target) { 下限 = 驱动.lowerLimit, 上限 = 驱动.upperLimit };')
      this.close()
      this.open('public static void 设关节体驱动(UnityEngine.ArticulationBody 体, int 轴, 关节体驱动 值)')
      this.push('var 驱动 = 轴 == 0 ? 体.xDrive : 轴 == 1 ? 体.yDrive : 体.zDrive;')
      this.push('驱动.stiffness = 值.刚度;')
      this.push('驱动.damping = 值.阻尼;')
      this.push('驱动.forceLimit = 值.最大力;')
      this.push('驱动.target = 值.目标;')
      this.push('驱动.lowerLimit = 值.下限;')
      this.push('驱动.upperLimit = 值.上限;')
      this.push('if (轴 == 0) 体.xDrive = 驱动; else if (轴 == 1) 体.yDrive = 驱动; else 体.zDrive = 驱动;')
      this.close()
      this.open('public static float 取细节层次过渡高度(UnityEngine.LODGroup 组, int 索引)')
      this.push('return 组.GetLODs()[索引].screenRelativeTransitionHeight;')
      this.close()
      this.open('public static void 设细节层次过渡高度(UnityEngine.LODGroup 组, int 索引, float 值)')
      this.push('var 层次 = 组.GetLODs();')
      this.push('var 层 = 层次[索引];')
      this.push('层.screenRelativeTransitionHeight = 值;')
      this.push('层次[索引] = 层;')
      this.push('组.SetLODs(层次);')
      this.close()
      this.open('public static float 取细节层次淡入宽度(UnityEngine.LODGroup 组, int 索引)')
      this.push('return 组.GetLODs()[索引].fadeTransitionWidth;')
      this.close()
      this.open('public static void 设细节层次淡入宽度(UnityEngine.LODGroup 组, int 索引, float 值)')
      this.push('var 层次 = 组.GetLODs();')
      this.push('var 层 = 层次[索引];')
      this.push('层.fadeTransitionWidth = 值;')
      this.push('层次[索引] = 层;')
      this.push('组.SetLODs(层次);')
      this.close()
      this.open('public static int 取细节层次渲染器数量(UnityEngine.LODGroup 组, int 索引)')
      this.push('return 组.GetLODs()[索引].renderers.Length;')
      this.close()
      this.open('public static UnityEngine.Renderer 取细节层次渲染器(UnityEngine.LODGroup 组, int 索引, int 子索引)')
      this.push('return 组.GetLODs()[索引].renderers[子索引];')
      this.close()
      this.open('public static void 移动动画关键帧(UnityEngine.AnimationCurve 曲线, int 索引, float 时间)')
      this.push('var 关键帧 = 曲线.keys[索引];')
      this.push('关键帧.time = 时间;')
      this.push('曲线.MoveKey(索引, 关键帧);')
      this.close()
      this.open('public static void 设动画关键帧切线(UnityEngine.AnimationCurve 曲线, int 索引, float 入切线, float 出切线)')
      this.push('var 关键帧 = 曲线.keys[索引];')
      this.push('关键帧.inTangent = 入切线;')
      this.push('关键帧.outTangent = 出切线;')
      this.push('曲线.MoveKey(索引, 关键帧);')
      this.close()
      this.open('public static float 取可配置关节限制(UnityEngine.ConfigurableJoint 关节, int 项)')
      this.push('switch (项)')
      this.push('{')
      this.indent++
      this.push('case 0: return 关节.linearLimit.limit;')
      this.push('case 1: return 关节.lowAngularXLimit.limit;')
      this.push('case 2: return 关节.highAngularXLimit.limit;')
      this.push('case 3: return 关节.angularYLimit.limit;')
      this.push('case 4: return 关节.angularZLimit.limit;')
      this.push('default: return 0f;')
      this.indent--
      this.push('}')
      this.close()
      this.open('public static void 设可配置关节限制(UnityEngine.ConfigurableJoint 关节, int 项, float 值)')
      this.push('switch (项)')
      this.push('{')
      this.indent++
      this.push('case 0: { var 限制 = 关节.linearLimit; 限制.limit = 值; 关节.linearLimit = 限制; break; }')
      this.push('case 1: { var 限制 = 关节.lowAngularXLimit; 限制.limit = 值; 关节.lowAngularXLimit = 限制; break; }')
      this.push('case 2: { var 限制 = 关节.highAngularXLimit; 限制.limit = 值; 关节.highAngularXLimit = 限制; break; }')
      this.push('case 3: { var 限制 = 关节.angularYLimit; 限制.limit = 值; 关节.angularYLimit = 限制; break; }')
      this.push('case 4: { var 限制 = 关节.angularZLimit; 限制.limit = 值; 关节.angularZLimit = 限制; break; }')
      this.push('default: break;')
      this.indent--
      this.push('}')
      this.close()
      this.open('public static float 取角色关节限制(UnityEngine.CharacterJoint 关节, int 项)')
      this.push('switch (项)')
      this.push('{')
      this.indent++
      this.push('case 0: return 关节.lowTwistLimit.limit;')
      this.push('case 1: return 关节.highTwistLimit.limit;')
      this.push('case 2: return 关节.swing1Limit.limit;')
      this.push('case 3: return 关节.swing2Limit.limit;')
      this.push('default: return 0f;')
      this.indent--
      this.push('}')
      this.close()
      this.open('public static void 设角色关节限制(UnityEngine.CharacterJoint 关节, int 项, float 值)')
      this.push('switch (项)')
      this.push('{')
      this.indent++
      this.push('case 0: { var 限制 = 关节.lowTwistLimit; 限制.limit = 值; 关节.lowTwistLimit = 限制; break; }')
      this.push('case 1: { var 限制 = 关节.highTwistLimit; 限制.limit = 值; 关节.highTwistLimit = 限制; break; }')
      this.push('case 2: { var 限制 = 关节.swing1Limit; 限制.limit = 值; 关节.swing1Limit = 限制; break; }')
      this.push('case 3: { var 限制 = 关节.swing2Limit; 限制.limit = 值; 关节.swing2Limit = 限制; break; }')
      this.push('default: break;')
      this.indent--
      this.push('}')
      this.close()
      this.open('public static float 取关节限制2D(UnityEngine.HingeJoint2D 关节, int 项)')
      this.push('switch (项)')
      this.push('{')
      this.indent++
      this.push('case 0: return 关节.limits.min;')
      this.push('case 1: return 关节.limits.max;')
      this.push('default: return 0f;')
      this.indent--
      this.push('}')
      this.close()
      this.open('public static void 设关节限制2D(UnityEngine.HingeJoint2D 关节, int 项, float 值)')
      this.push('switch (项)')
      this.push('{')
      this.indent++
      this.push('case 0: { var 限制 = 关节.limits; 限制.min = 值; 关节.limits = 限制; break; }')
      this.push('case 1: { var 限制 = 关节.limits; 限制.max = 值; 关节.limits = 限制; break; }')
      this.push('default: break;')
      this.indent--
      this.push('}')
      this.close()
      this.open('public static float 取关节限制2D(UnityEngine.SliderJoint2D 关节, int 项)')
      this.push('switch (项)')
      this.push('{')
      this.indent++
      this.push('case 0: return 关节.limits.min;')
      this.push('case 1: return 关节.limits.max;')
      this.push('default: return 0f;')
      this.indent--
      this.push('}')
      this.close()
      this.open('public static void 设关节限制2D(UnityEngine.SliderJoint2D 关节, int 项, float 值)')
      this.push('switch (项)')
      this.push('{')
      this.indent++
      this.push('case 0: { var 限制 = 关节.limits; 限制.min = 值; 关节.limits = 限制; break; }')
      this.push('case 1: { var 限制 = 关节.limits; 限制.max = 值; 关节.limits = 限制; break; }')
      this.push('default: break;')
      this.indent--
      this.push('}')
      this.close()
      this.open('public static float 取关节马达2D(UnityEngine.HingeJoint2D 关节, int 项)')
      this.emitJointMotorGetter('关节')
      this.open('public static void 设关节马达2D(UnityEngine.HingeJoint2D 关节, int 项, float 值)')
      this.emitJointMotorSetter('关节')
      this.open('public static float 取关节马达2D(UnityEngine.SliderJoint2D 关节, int 项)')
      this.emitJointMotorGetter('关节')
      this.open('public static void 设关节马达2D(UnityEngine.SliderJoint2D 关节, int 项, float 值)')
      this.emitJointMotorSetter('关节')
      this.open('public static float 取关节马达2D(UnityEngine.WheelJoint2D 关节, int 项)')
      this.emitJointMotorGetter('关节')
      this.open('public static void 设关节马达2D(UnityEngine.WheelJoint2D 关节, int 项, float 值)')
      this.emitJointMotorSetter('关节')
      this.open('public static float 取车轮悬挂2D(UnityEngine.WheelJoint2D 关节, int 项)')
      this.push('switch (项)')
      this.push('{')
      this.indent++
      this.push('case 0: return 关节.suspension.dampingRatio;')
      this.push('case 1: return 关节.suspension.frequency;')
      this.push('case 2: return 关节.suspension.angle;')
      this.push('default: return 0f;')
      this.indent--
      this.push('}')
      this.close()
      this.open('public static void 设车轮悬挂2D(UnityEngine.WheelJoint2D 关节, int 项, float 值)')
      this.push('switch (项)')
      this.push('{')
      this.indent++
      this.push('case 0: { var 悬挂 = 关节.suspension; 悬挂.dampingRatio = 值; 关节.suspension = 悬挂; break; }')
      this.push('case 1: { var 悬挂 = 关节.suspension; 悬挂.frequency = 值; 关节.suspension = 悬挂; break; }')
      this.push('case 2: { var 悬挂 = 关节.suspension; 悬挂.angle = 值; 关节.suspension = 悬挂; break; }')
      this.push('default: break;')
      this.indent--
      this.push('}')
      this.close()
      this.open('public static float 取固定关节2D(UnityEngine.FixedJoint2D 关节, int 项)')
      this.push('switch (项)')
      this.push('{')
      this.indent++
      this.push('case 0: return 关节.dampingRatio;')
      this.push('case 1: return 关节.frequency;')
      this.push('default: return 0f;')
      this.indent--
      this.push('}')
      this.close()
      this.open('public static void 设固定关节2D(UnityEngine.FixedJoint2D 关节, int 项, float 值)')
      this.push('switch (项)')
      this.push('{')
      this.indent++
      this.push('case 0: 关节.dampingRatio = 值; break;')
      this.push('case 1: 关节.frequency = 值; break;')
      this.push('default: break;')
      this.indent--
      this.push('}')
      this.close()
      this.open('public static void 设粒子大小曲线(UnityEngine.ParticleSystem 系统, UnityEngine.AnimationCurve 值)')
      this.push('var 模 = 系统.sizeOverLifetime;')
      this.push('模.size = new UnityEngine.ParticleSystem.MinMaxCurve(1f, 值);')
      this.close()
      this.open('public static void 设渐变颜色键(UnityEngine.Gradient 渐变, List<UnityEngine.Color> 颜色, List<double> 时间)')
      this.push('if (颜色.Count != 时间.Count) throw new ArgumentException("颜色与时间数量必须一致");')
      this.push('var 键 = new UnityEngine.GradientColorKey[颜色.Count];')
      this.push('for (int i = 0; i < 颜色.Count; i++) 键[i] = new UnityEngine.GradientColorKey(颜色[i], (float)时间[i]);')
      this.push('渐变.SetKeys(键, 渐变.alphaKeys);')
      this.close()
      this.open('public static void 设渐变透明键(UnityEngine.Gradient 渐变, List<double> 透明, List<double> 时间)')
      this.push('if (透明.Count != 时间.Count) throw new ArgumentException("透明度与时间数量必须一致");')
      this.push('var 键 = new UnityEngine.GradientAlphaKey[透明.Count];')
      this.push('for (int i = 0; i < 透明.Count; i++) 键[i] = new UnityEngine.GradientAlphaKey((float)透明[i], (float)时间[i]);')
      this.push('渐变.SetKeys(渐变.colorKeys, 键);')
      this.close()
      this.close()
      this.push('')
    }
  }

  private emitUnityFileCleanup(): void {
    this.push('#if UNITY_6000_6_OR_NEWER || UNITY_7000_0_OR_NEWER')
    this.push('[global::UnityEngine.OnExitingPlayMode]')
    this.open('private static void 清理文件句柄()')
    this.push('释放文件句柄(读文件句柄);')
    this.push('释放文件句柄(写文件句柄);')
    this.push('读文件末尾.Clear();')
    this.push('下一个文件句柄 = 0;')
    this.close()
    this.open('private static void 释放文件句柄<T>(Dictionary<int, T> 句柄) where T : IDisposable')
    this.open('foreach (var 文件 in 句柄.Values)')
    this.push('try { 文件.Dispose(); }')
    this.push('catch (IOException 错误) { UnityEngine.Debug.LogException(错误); }')
    this.close()
    this.push('句柄.Clear();')
    this.close()
    this.push('#endif')
  }

  private emitUnityVersionedMembers(): void {
    this.push('#if UNITY_6000_0_OR_NEWER || UNITY_7000_0_OR_NEWER')
    this.push('public const AnimatorUpdateMode 固定动画更新 = AnimatorUpdateMode.Fixed;')
    this.push('#else')
    this.push('public const AnimatorUpdateMode 固定动画更新 = AnimatorUpdateMode.AnimatePhysics;')
    this.push('#endif')
    this.open('public static void 设更新模式(Animator 动画器, AnimatorUpdateMode 值)')
    this.push('动画器.updateMode = 值;')
    this.push('#if UNITY_6000_0_OR_NEWER || UNITY_7000_0_OR_NEWER')
    this.push('动画器.animatePhysics = 值 == 固定动画更新;')
    this.push('#endif')
    this.close()
    this.push('#if UNITY_6000_5_OR_NEWER || UNITY_7000_0_OR_NEWER')
    this.push('private static readonly Dictionary<UnityEngine.EntityId, int> 实例编号 = new Dictionary<UnityEngine.EntityId, int>();')
    this.push('private static int 最后实例编号;')
    this.push('#endif')
    this.open('public static int 取实例ID(UnityEngine.Object 对象)')
    this.push('#if UNITY_6000_5_OR_NEWER || UNITY_7000_0_OR_NEWER')
    this.push('var 实体 = 对象.GetEntityId();')
    this.open('if (!实例编号.TryGetValue(实体, out int 编号))')
    this.push('编号 = checked(++最后实例编号);')
    this.push('实例编号.Add(实体, 编号);')
    this.close()
    this.push('return 编号;')
    this.push('#else')
    this.push('return 对象.GetInstanceID();')
    this.push('#endif')
    this.close()
    this.open('public static ulong 取实体ID(UnityEngine.Object 对象)')
    this.push('#if UNITY_6000_5_OR_NEWER || UNITY_7000_0_OR_NEWER')
    this.push('return UnityEngine.EntityId.ToULong(对象.GetEntityId());')
    this.push('#else')
    this.push('return unchecked((uint)对象.GetInstanceID());')
    this.push('#endif')
    this.close()
    this.open('public static int 取刷新率(Resolution 分辨率)')
    this.push('#if UNITY_2022_3_OR_NEWER || UNITY_7000_0_OR_NEWER')
    this.push('return (int)Math.Round(分辨率.refreshRateRatio.value);')
    this.push('#else')
    this.push('return 分辨率.refreshRate;')
    this.push('#endif')
    this.close()
    this.open('public static int 取纹理质量()')
    this.push('#if UNITY_2022_3_OR_NEWER || UNITY_7000_0_OR_NEWER')
    this.push('return QualitySettings.globalTextureMipmapLimit;')
    this.push('#else')
    this.push('return QualitySettings.masterTextureLimit;')
    this.push('#endif')
    this.close()
    this.open('public static void 设纹理质量(int 值)')
    this.push('#if UNITY_2022_3_OR_NEWER || UNITY_7000_0_OR_NEWER')
    this.push('QualitySettings.globalTextureMipmapLimit = 值;')
    this.push('#else')
    this.push('QualitySettings.masterTextureLimit = 值;')
    this.push('#endif')
    this.close()
  }

  private emitUnityPhysicsMembers(): void {
    const bodyProperties = (velocity: string, drag: string, angularDrag: string) => {
      for (const [body, vector] of [['Rigidbody', 'Vector3'], ['Rigidbody2D', 'Vector2']]) {
        this.push(`public static ${vector} 取速度(${body} 对象) => 对象.${velocity};`)
        this.push(`public static void 设速度(${body} 对象, ${vector} 值) => 对象.${velocity} = 值;`)
        damping(body, drag, angularDrag)
      }
    }
    const damping = (body: string, drag: string, angularDrag: string) => {
      this.push(`public static float 取阻力(${body} 对象) => 对象.${drag};`)
      this.push(`public static void 设阻力(${body} 对象, float 值) => 对象.${drag} = 值;`)
      this.push(`public static float 取角阻力(${body} 对象) => 对象.${angularDrag};`)
      this.push(`public static void 设角阻力(${body} 对象, float 值) => 对象.${angularDrag} = 值;`)
    }
    this.push('#if UNITY_6000_0_OR_NEWER || UNITY_7000_0_OR_NEWER')
    bodyProperties('linearVelocity', 'linearDamping', 'angularDamping')
    this.push('#else')
    bodyProperties('velocity', 'drag', 'angularDrag')
    this.push('#endif')
    this.push('#if UNITY_6000_1_OR_NEWER || UNITY_7000_0_OR_NEWER')
    damping('AreaEffector2D', 'linearDamping', 'angularDamping')
    damping('PointEffector2D', 'linearDamping', 'angularDamping')
    this.push('#else')
    damping('AreaEffector2D', 'drag', 'angularDrag')
    damping('PointEffector2D', 'drag', 'angularDrag')
    this.push('#endif')
    this.push('public static Vector3 取速度(CharacterController 对象) => 对象.velocity;')
    this.push('public static Vector3 取速度(UnityEngine.AI.NavMeshAgent 对象) => 对象.velocity;')
    for (const body of ['Rigidbody', 'ArticulationBody']) {
      this.push(`public static Vector3 取角速度(${body} 对象) => 对象.angularVelocity;`)
      this.push(`public static void 设角速度(${body} 对象, Vector3 值) => 对象.angularVelocity = 值;`)
    }
    this.push('public static float 取角速度(Rigidbody2D 对象) => 对象.angularVelocity;')
    this.push('public static void 设角速度(Rigidbody2D 对象, double 值) => 对象.angularVelocity = (float)值;')
    this.push('public static float 取角速度(UnityEngine.AI.NavMeshAgent 对象) => 对象.angularSpeed;')
    this.push('public static void 设角速度(UnityEngine.AI.NavMeshAgent 对象, double 值) => 对象.angularSpeed = (float)值;')
  }

  private emitUnityUiMethods(): void {
    this.push('public static float 取宽高比(UnityEngine.UI.AspectRatioFitter 控件) => 控件.aspectRatio;')
    this.open('public static UnityEngine.Color 取选择颜色(UnityEngine.UI.Selectable 控件, int 状态)')
    this.push('var 颜色块 = 控件.colors;')
    this.push('if (状态 == 0) return 颜色块.normalColor;')
    this.push('if (状态 == 1) return 颜色块.highlightedColor;')
    this.push('if (状态 == 2) return 颜色块.pressedColor;')
    this.push('if (状态 == 3) return 颜色块.selectedColor;')
    this.push('return 颜色块.disabledColor;')
    this.close()
    this.open('public static void 设选择颜色(UnityEngine.UI.Selectable 控件, int 状态, UnityEngine.Color 颜色)')
    this.push('var 颜色块 = 控件.colors;')
    this.push('if (状态 == 0) 颜色块.normalColor = 颜色;')
    this.push('else if (状态 == 1) 颜色块.highlightedColor = 颜色;')
    this.push('else if (状态 == 2) 颜色块.pressedColor = 颜色;')
    this.push('else if (状态 == 3) 颜色块.selectedColor = 颜色;')
    this.push('else 颜色块.disabledColor = 颜色;')
    this.push('控件.colors = 颜色块;')
    this.close()
    this.open('public static double 取颜色倍数(UnityEngine.UI.Selectable 控件)')
    this.push('return 控件.colors.colorMultiplier;')
    this.close()
    this.open('public static void 设颜色倍数(UnityEngine.UI.Selectable 控件, double 倍数)')
    this.push('var 颜色块 = 控件.colors;')
    this.push('颜色块.colorMultiplier = (float)倍数;')
    this.push('控件.colors = 颜色块;')
    this.close()
    this.open('public static UnityEngine.Sprite 取按钮精灵状态(UnityEngine.UI.Button 按钮, int 状态)')
    this.push('var 精灵块 = 按钮.spriteState;')
    this.push('if (状态 == 0) return 精灵块.highlightedSprite;')
    this.push('if (状态 == 1) return 精灵块.pressedSprite;')
    this.push('if (状态 == 2) return 精灵块.selectedSprite;')
    this.push('return 精灵块.disabledSprite;')
    this.close()
    this.open('public static void 设按钮精灵状态(UnityEngine.UI.Button 按钮, int 状态, UnityEngine.Sprite 精灵)')
    this.push('var 精灵块 = 按钮.spriteState;')
    this.push('if (状态 == 0) 精灵块.highlightedSprite = 精灵;')
    this.push('else if (状态 == 1) 精灵块.pressedSprite = 精灵;')
    this.push('else if (状态 == 2) 精灵块.selectedSprite = 精灵;')
    this.push('else 精灵块.disabledSprite = 精灵;')
    this.push('按钮.spriteState = 精灵块;')
    this.close()
    this.open('public static string 取按钮动画触发器(UnityEngine.UI.Button 按钮, int 状态)')
    this.push('var 触发块 = 按钮.animationTriggers;')
    this.push('if (状态 == 0) return 触发块.normalTrigger;')
    this.push('if (状态 == 1) return 触发块.highlightedTrigger;')
    this.push('if (状态 == 2) return 触发块.pressedTrigger;')
    this.push('if (状态 == 3) return 触发块.selectedTrigger;')
    this.push('return 触发块.disabledTrigger;')
    this.close()
    this.open('public static void 设按钮动画触发器(UnityEngine.UI.Button 按钮, int 状态, string 值)')
    this.push('var 触发块 = 按钮.animationTriggers;')
    this.push('if (状态 == 0) 触发块.normalTrigger = 值;')
    this.push('else if (状态 == 1) 触发块.highlightedTrigger = 值;')
    this.push('else if (状态 == 2) 触发块.pressedTrigger = 值;')
    this.push('else if (状态 == 3) 触发块.selectedTrigger = 值;')
    this.push('else 触发块.disabledTrigger = 值;')
    this.push('按钮.animationTriggers = 触发块;')
    this.close()
    this.open('public static UnityEngine.UI.Navigation.Mode 取导航模式(UnityEngine.UI.Selectable 控件)')
    this.push('return 控件.navigation.mode;')
    this.close()
    this.open('public static void 设导航模式(UnityEngine.UI.Selectable 控件, UnityEngine.UI.Navigation.Mode 模式)')
    this.push('var 导航 = 控件.navigation;')
    this.push('导航.mode = 模式;')
    this.push('控件.navigation = 导航;')
    this.close()
  }

  generateUnityUiFile(): string {
    this.out = []
    this.emitImports()
    this.open('public static partial class Unity运行时')
    this.emitUnityUiMethods()
    this.close()
    return this.out.join('\n') + '\n'
  }

  private emitJointMotorGetter(关节: string): void {
    this.push('switch (项)')
    this.push('{')
    this.indent++
    this.push(`case 0: return ${关节}.motor.motorSpeed;`)
    this.push(`case 1: return ${关节}.motor.maxMotorTorque;`)
    this.push('default: return 0f;')
    this.indent--
    this.push('}')
    this.close()
  }

  private emitJointMotorSetter(关节: string): void {
    this.push('switch (项)')
    this.push('{')
    this.indent++
    this.push(`case 0: { var 马达 = ${关节}.motor; 马达.motorSpeed = 值; ${关节}.motor = 马达; break; }`)
    this.push(`case 1: { var 马达 = ${关节}.motor; 马达.maxMotorTorque = 值; ${关节}.motor = 马达; break; }`)
    this.push('default: break;')
    this.indent--
    this.push('}')
    this.close()
  }

  private emitUnityGlobals(): void {
    this.open(`public static partial class ${this.unityGlobals}`)
    for (const s of this.unit.stmts) {
      if (s.kind === 'localFunc' && !UNITY_PRELUDE_FUNCS.has(s.name)) this.emitLocalFunc(s, true, true)
    }
    this.emitTopLevelVars(true)
    this.close()
  }

  private emitUnityStart(): void {
    this.open(`public class ${this.entryName} : MonoBehaviour`)
    this.open('private void Start()')
    for (const s of this.unit.stmts) this.emitTopLevelStmt(s)
    this.close()
    this.close()
  }

  private emitEntry(): void {
    if (this.unity) {
      this.emitUnityGlobals()
      if (this.unit.stmts.some(s => s.kind !== 'localFunc')) this.emitUnityStart()
      return
    }
    this.open('public static class 入口')
    if (this.hotEntry) this.push('public const int CsayHotModuleVersion = 1;')
    if (this.hotComponent) this.push(`public static Type CsayHotComponentType() => typeof(${csharpIdentifier(this.hotComponent)});`)
    for (const s of this.unit.stmts) {
      if (s.kind === 'localFunc' && !(this.unity && UNITY_PRELUDE_FUNCS.has(s.name))) {
        const exported = this.hotEntry !== undefined && this.hotComponent === undefined && s.sourceFile === this.hotEntry &&
          !s.genericInstance && !!s.modifiers?.includes('公开')
        this.withHotSource(s.sourceFile, () => this.emitLocalFunc(s, true, exported))
      }
    }
    if (this.hotEntry) { this.close(); return }
    this.emitTopLevelVars()
    this.push('public static void Main()')
    this.push('{')
    this.indent++
    for (const s of this.unit.stmts) this.emitTopLevelStmt(s)
    this.indent--
    this.push('}')
    this.close()
  }

  private emitTopLevelVars(global = false): void {
    const vars = this.unit.stmts.filter((s): s is Stmt & { kind: 'var' } => s.kind === 'var')
    for (const s of vars) this.setLocalType(s.name, s.type)
    for (const s of vars) {
      this.sourceLine(s.line)
      const type = this.resolveType(s.type)
      if (global && s.init !== null) {
        this.push(`public static ${type} ${s.name} = ${this.initText(s.init, type)};`)
      } else {
        this.push(`${global ? 'public' : 'private'} static ${type} ${s.name};`)
      }
    }
  }

  private emitTopLevelStmt(s: Stmt): void {
    if (s.kind === 'localFunc') return
    if (s.kind === 'var') {
      if (this.unity || s.init === null) return
      const type = this.resolveType(s.type)
      if (s.init.kind === 'lambda') {
        const captures = this.lambdaCaptures(s.init)
        if (captures.length > 0) {
          const saved = this.captureAliases
          this.captureAliases = new Map(saved)
          for (const name of captures) {
            const alias = `__cap${this.captureSeq++}`
            this.push(`var ${alias} = ${name};`)
            this.captureAliases.set(name, alias)
          }
          this.suppressCapture = true
          this.push(`${s.name} = ${this.expr(s.init)};`)
          this.suppressCapture = false
          this.captureAliases = saved
          this.setLocalType(s.name, s.type)
          return
        }
      }
      const init = this.initText(s.init, type)
      this.push(`${s.name} = ${init};`)
      this.setLocalType(s.name, s.type)
      return
    }
    this.emitStmt(s)
  }

  private emitLocalFunc(s: Stmt & { kind: 'localFunc' }, top: boolean, global = false): void {
    const previousSource = this.sourcePath
    if (previousSource && s.genericOrigin && !/["\r\n]/.test(s.genericOrigin)) {
      this.sourcePath = posix.normalize(posix.join(posix.dirname(previousSource), s.genericOrigin))
    }
    try {
      this.sourceLine(s.line)
      const mods = top ? (global ? 'public static ' : 'private static ') : ''
      const name = s.genericInstance ? this.unityFunctionNames.get(s.name) ?? s.name : s.name
      this.push(`${mods}${this.resolveType(s.ret)} ${name}(${this.params(s.params)})`)
      this.emitStmt(s.body)
    } finally {
      this.sourcePath = previousSource
    }
  }

  // ---------------- 语句 ----------------

  private caseRange(label: Expr | null): number[] | null {
    if (!label || label.kind !== 'binary' || label.op !== '..') return null
    const lo = this.intConst(label.left)
    const hi = this.intConst(label.right)
    if (lo === null || hi === null) throw new CSharpUnsupported('选择 的整数范围只能使用整数字面量')
    if (hi < lo) throw new CSharpUnsupported('选择 的整数范围起点不能大于终点')
    if (hi - lo > 1000) throw new CSharpUnsupported('选择 的整数范围过大')
    const values: number[] = []
    for (let v = lo; v <= hi; v++) values.push(v)
    return values
  }

  private intConst(e: Expr): number | null {
    if (e.kind === 'int') {
      const n = Number(e.text.replace(/_/g, ''))
      return Number.isSafeInteger(n) ? n : null
    }
    if (e.kind === 'unary' && e.op === '-') {
      const n = this.intConst(e.operand)
      return n === null ? null : -n
    }
    return null
  }

  private emitStmt(s: Stmt): void {
    this.sourceLine(s.line)
    switch (s.kind) {
      case 'block':
        this.push('{')
        this.indent++
        for (const x of s.stmts) this.emitStmt(x)
        this.indent--
        this.push('}')
        return
      case 'var': {
        const type = this.resolveType(s.type)
        const init = s.init !== null ? ` = ${this.initText(s.init, type)}` : type.endsWith('?') ? ' = null' : ''
        this.push(`${type} ${s.name}${init};`)
        this.setLocalType(s.name, s.type)
        return
      }
      case 'expr':
        this.push(`${this.exprStmt(s.expr)};`)
        return
      case 'if':
        this.push(`if (${this.expr(s.cond)})`)
        this.emitBody(s.then)
        if (s.els !== null) {
          this.push('else')
          this.emitBody(s.els)
        }
        return
      case 'while':
        this.push(`while (${this.expr(s.cond)})`)
        this.emitBody(s.body)
        return
      case 'dowhile':
        this.push('do')
        this.emitBody(s.body)
        this.push(`while (${this.expr(s.cond)});`)
        return
      case 'for': {
        let init = ''
        if (s.init !== null) {
          if (s.init.kind === 'var') {
            init = `${this.resolveType(s.init.type)} ${s.init.name}` +
              (s.init.init === null ? '' : ` = ${this.expr(s.init.init, this.resolveType(s.init.type))}`)
          } else if (s.init.kind === 'expr') {
            init = this.exprStmt(s.init.expr)
          } else {
            throw new CSharpUnsupported('循环初始化只支持变量或表达式')
          }
        }
        const cond = s.cond === null ? '' : this.expr(s.cond)
        const step = s.step.map((x) => this.exprStmt(x)).join(', ')
        this.push(`for (${init}; ${cond}; ${step})`)
        this.emitBody(s.body)
        return
      }
      case 'foreach': {
        const elem = s.elemType === null || (s.elemType.kind === 'named' && s.elemType.name === '条目')
          ? 'var' : this.resolveType(s.elemType)
        const iter = this.expr(s.iter)
        const collection = this.collectionType(s.iter)
        const source = collection !== undefined && collection.startsWith('List<')
          ? `new ${collection}(${iter})`
          : iter
        this.push(`foreach (${elem} ${s.name} in ${source})`)
        this.emitBody(s.body)
        return
      }
      case 'switch': {
        this.push(`switch (${this.expr(s.subject)})`)
        this.push('{')
        this.indent++
        for (const c of s.clauses) {
          const range = this.caseRange(c.label)
          if (range !== null) for (const v of range) this.push(`case ${v}:`)
          else if (c.label === null) this.push('default:')
          else this.push(`case ${this.expr(c.label)}:`)
          this.indent++
          for (const x of c.stmts) this.emitStmt(x)
          if (c.stmts.length > 0 && !this.terminates(c.stmts[c.stmts.length - 1])) {
            this.push('break;')
          }
          this.indent--
        }
        this.indent--
        this.push('}')
        return
      }
      case 'return':
        this.push(s.value === null ? 'return;' : `return ${this.expr(s.value)};`)
        return
      case 'break':
        this.push('break;')
        return
      case 'continue':
        this.push('continue;')
        return
      case 'throw':
        this.push(`throw ${this.expr(s.value)};`)
        return
      case 'try': {
        this.push('try')
        this.emitBody(s.body)
        for (const c of s.catches) {
          const filter = c.filter === undefined || c.filter === null ? '' : ` when (${this.expr(c.filter)})`
          this.push(`catch (${this.resolveType(c.type)} ${c.name})${filter}`)
          this.emitBody(c.body)
        }
        if (s.fin !== null) {
          this.push('finally')
          this.emitBody(s.fin)
        }
        return
      }
      case 'region':
        this.emitStmt(s.body)
        return
      case 'using': {
        const name = this.next('__使用')
        this.push(`var ${name} = ${this.expr(s.target)};`)
        this.push('try')
        this.emitBody(s.body)
        this.push('finally')
        this.push('{')
        this.indent++
        this.push(`if (${name} != null) ${name}.关闭();`)
        this.indent--
        this.push('}')
        return
      }
      case 'localFunc':
        this.emitLocalFunc(s, false)
        return
      case 'empty':
        this.push(';')
        return
    }
  }

  private emitBody(s: Stmt): void {
    if (s.kind === 'block') {
      this.emitStmt(s)
      return
    }
    this.push('{')
    this.indent++
    this.emitStmt(s)
    this.indent--
    this.push('}')
  }

  private terminates(s: Stmt): boolean {
    if (s.kind === 'return' || s.kind === 'throw' || s.kind === 'break' || s.kind === 'continue') return true
    if (s.kind === 'block') return s.stmts.length > 0 && this.terminates(s.stmts[s.stmts.length - 1])
    if (s.kind === 'if') return s.els !== null && this.terminates(s.then) && this.terminates(s.els)
    return false
  }

  // ---------------- 表达式 ----------------

  private expr(e: Expr, expected?: string): string {
    switch (e.kind) {
      case 'int':
        if (expected === 'Csay十进制') return `Csay十进制.从长(${e.text}L)`
        return expected === 'long' ? `${e.text}L` : e.text
      case 'float':
        if (expected === 'float') return `${e.text}f`
        if (expected === 'Csay十进制') {
          if (/[eE]/.test(e.text)) return `Csay十进制.从双精度(${e.text})`
          return `Csay十进制.从文本("${e.text.replace(/\.0$/, '')}")`
        }
        return e.text
      case 'char':
        return this.charLit(e.value)
      case 'string':
        return this.stringLit(e)
      case 'bool':
        return e.value ? 'true' : 'false'
      case 'null':
        return 'null'
      case 'name':
        if (this.captureAliases.has(e.name)) return this.captureAliases.get(e.name)!
        if (e.name === '自') return 'this'
        if (e.name === '基') return 'base'
        return e.name
      case 'this':
        return 'this'
      case 'base':
        return 'base'
      case 'value':
        return 'value'
      case 'binary': {
        if (e.op === '是') {
          if (e.right.kind !== 'name') throw new CSharpUnsupported('「是」右边必须是类型名')
          const types: Record<string, string> = {
            '整数': 'int', '长小数': 'double', '浮点数': 'float',
            '真假': 'bool', '文本': 'string', '字符': 'char', '空': 'null',
          }
          const alias = this.unityAliases?.get(e.right.name)
          const type = alias ? `global::${alias.nativeType}` : types[e.right.name]
          if (type === undefined) throw new CSharpUnsupported(`「是」不支持类型「${e.right.name}」`)
          return type === 'null' ? `(${this.expr(e.left)} is null)` : `(${this.expr(e.left)} is ${type})`
        }
        if (e.op === '..') {
          const a = this.expr(e.left)
          const b = this.expr(e.right)
          return `System.Linq.Enumerable.ToList(System.Linq.Enumerable.Range(${a}, System.Math.Max(0, ${b} - ${a})))`
        }
        const op = BINARY[e.op] ?? e.op
        const leftType = this.exprType(e.left)
        const rightType = this.exprType(e.right)
        if (leftType === 'Csay十进制?' || rightType === 'Csay十进制?') {
          return `(${this.expr(e.left)} ${op} ${this.expr(e.right)})`
        }
        const refOperand = (x: Expr) => x.kind === 'name' || x.kind === 'member' || x.kind === 'null'
        if ((op === '==' || op === '!=') && (/Exception$/.test(leftType ?? '') || /Exception$/.test(rightType ?? ''))) {
          const same = `Csay运行时.异常相等(${this.expr(e.left)}, ${this.expr(e.right)})`
          return op === '==' ? `(${same})` : `(!${same})`
        }
        if ((op === '==' || op === '!=') && refOperand(e.left) && refOperand(e.right) &&
            (this.isDelegateType(leftType) || this.isDelegateType(rightType) || this.isInterfaceType(leftType) || this.isInterfaceType(rightType))) {
          const same = `object.ReferenceEquals(${this.expr(e.left)}, ${this.expr(e.right)})`
          const nullSide = e.left.kind === 'null' || e.right.kind === 'null'
          return nullSide && op === '!=' ? `(!${same})` : `(${same})`
        }
        if ((leftType === 'long' && rightType === 'ulong') || (leftType === 'ulong' && rightType === 'long')) {
          return `(((long)${this.expr(e.left)}) ${op} ((long)${this.expr(e.right)}))`
        }
        if (leftType === 'Csay十进制' || rightType === 'Csay十进制') {
          const dec = (x: Expr): string => {
            if (x.kind === 'float' || x.kind === 'int') return this.expr(x, 'Csay十进制')
            const t = this.exprType(x)
            if (t === 'Csay十进制') return this.expr(x)
            if (t === 'double' || t === 'float') return `Csay十进制.从双精度(${this.expr(x)})`
            return `Csay十进制.从长((long)(${this.expr(x)}))`
          }
          return `(${dec(e.left)} ${op} ${dec(e.right)})`
        }
        return `(${this.expr(e.left)} ${op} ${this.expr(e.right)})`
      }
      case 'unary': {
        const op = UNARY[e.op] ?? e.op
        return `(${op}${this.expr(e.operand)})`
      }
      case 'postfix':
        return `(${this.expr(e.operand)}${e.op})`
      case 'assign':
        return `(${this.assignText(e)})`
      case 'cond':
        return `(${this.expr(e.cond)} ? ${this.expr(e.then)} : ${this.expr(e.else)})`
      case 'call':
        return this.call(e)
      case 'named':
        throw new CSharpUnsupported('命名参数只能出现在调用实参里')
      case 'byref':
        throw new CSharpUnsupported('引用/输出实参只能出现在调用实参里')
      case 'member': {
        if (e.unityAlias) return this.unityMember(e, e.unityAlias)
        const constant = this.constFields.get(e.name)
        if (constant !== undefined) return this.expr(constant)
        const path = this.memberPath(e.target)
        if (path !== null) {
          const enumName = path.split('.').pop() ?? path
          if (this.unity && UNITY_ENUM_MEMBERS[enumName] !== undefined) {
            if (enumName === '动画更新' && e.name === '物理') return 'Unity运行时.固定动画更新'
            const member = UNITY_ENUM_MEMBERS[enumName][1][e.name]
            if (member !== undefined) return `${UNITY_ENUM_MEMBERS[enumName][0]}.${member}`
          }
          if (this.typeKind.get(enumName) === 'enum') return `${enumName}.${e.name}`
        }
        const target = this.expr(e.target)
        if (e.name === '长度') return `Csay运行时.长度(${target})`
        if (e.name === '数量') return `Csay运行时.数量(${target})`
        const name = e.csayMethod ? e.name : this.memberName(e.name)
        const structType = this.exprType(e.target) ?? ''
        if (e.name === '类型' && /Exception$/.test(structType)) return `Csay运行时.异常类型(${target})`
        if (e.name === '信息' && /Exception$/.test(structType)) return `Csay运行时.异常信息(${target})`
        const lowered = this.unity && /(?:^|\.)(Vector[234]|Quaternion|Color)$/.test(structType) &&
          ['X', 'Y', 'Z', 'W', 'R', 'G', 'B', 'A'].includes(e.name)
          ? e.name.toLowerCase()
          : name
        const raw = `${target}${e.nullSafe === true ? '?.' : '.'}${lowered}`
        return e.nullSafe === true ? this.nullSafe(raw, e.name) : raw
      }
      case 'index': {
        const target = this.expr(e.target)
        if (this.exprType(e.target) === 'string') return `Csay运行时.文本下标(${target}, ${this.expr(e.index)})`
        return `${target}[${this.expr(e.index)}]`
      }
      case 'copy': {
        let tt: TypeRef | undefined
        if (e.target.kind === 'name') tt = this.localTypes.get(e.target.name) ?? this.memberTypes.get(e.target.name)
        else if (e.target.kind === 'member') tt = this.memberTypes.get(e.target.name)
        else if (e.target.kind === 'call') {
          if (e.target.callee.kind === 'member') tt = this.memberTypes.get(e.target.callee.name)
          else if (e.target.callee.kind === 'name') tt = this.memberTypes.get(e.target.callee.name)
        }
        if (tt === undefined) throw new CSharpUnsupported('无法确定复制目标的类型')
        const type = this.resolveType(tt)
        const target = this.expr(e.target)
        const isClass = tt.kind === 'named' && this.typeKind.get(tt.name) === 'class'
        const tmp = `__csay_${this.fresh++}`
        const assigns = e.inits.map((x) => `${tmp}.${x.name} = ${this.expr(x.value)};`).join(' ')
        const init = isClass ? `${target}.__Csay克隆<${type}>()` : target
        return `((System.Func<${type}>)(() => { var ${tmp} = ${init}; ${assigns} return ${tmp}; }))()`
      }
      case 'new': {
        const type = this.resolveType(e.type)
        let args = e.args.map((x) => this.arg(x))
        if (args.length === 0 && e.type.kind === 'named' && this.typeKind.get(e.type.name) === 'struct') {
          const defaults = this.ctorDefaults.get(e.type.name)?.find((ds) => ds.every((d) => d !== null))
          if (defaults !== undefined) args = defaults.map((d) => this.expr(d as Expr))
        }
        const inits = e.inits === undefined || e.inits.length === 0
          ? ''
          : ` { ${e.inits.map((x) => `${x.name} = ${this.expr(x.value)}`).join(', ')} }`
        if (this.unity && (type === 'Vector3' || type === 'Vector2' || type === 'Vector4' || type === 'Color' || type === 'Rect')) {
          return `new ${type}(${args.map((a) => `(float)(${a})`).join(', ')})${inits}`
        }
        return `new ${type}(${args.join(', ')})${inits}`
      }
      case 'cast':
        if (e.type.kind === 'named' && e.type.name === '文本') {
          return `Csay运行时.显示(${this.expr(e.expr)})`
        }
        if (e.type.kind === 'named' && e.type.name === '十进制') {
          const source = this.exprType(e.expr)
          if (source === 'Csay十进制') return this.expr(e.expr)
          if (source === 'object') return `Csay十进制.从文本(Csay运行时.显示(${this.expr(e.expr)}))`
          if (source === 'double' || source === 'float') return `Csay十进制.从双精度(${this.expr(e.expr)})`
          if (source === 'string' || source === '文本') return `Csay十进制.从文本(${this.expr(e.expr)})`
          return `Csay十进制.从长((long)(${this.expr(e.expr)}))`
        }
        if (this.exprType(e.expr) === 'Csay十进制') {
          const target = this.resolveType(e.type)
          if (['int', 'long', 'short', 'sbyte', 'byte', 'ushort', 'uint', 'ulong'].includes(target)) {
            return `((${target})((long)(${this.expr(e.expr)})))`
          }
          if (target === 'double' || target === 'float') return `((${target})((double)(${this.expr(e.expr)})))`
        }
        if (this.exprType(e.expr) === 'object') {
          const target = this.resolveType(e.type)
          if (['int', 'long', 'short', 'sbyte', 'byte', 'ushort', 'uint', 'ulong'].includes(target)) return `((${target})Csay运行时.取整数(${this.expr(e.expr)}))`
          if (target === 'double') return `Csay运行时.取浮点(${this.expr(e.expr)})`
          if (target === 'float') return `Csay运行时.取浮点32(${this.expr(e.expr)})`
        }
        if (e.expr.kind === 'string' || this.exprType(e.expr) === 'string' || this.exprType(e.expr) === '文本') {
          const target = this.resolveType(e.type)
          if (['int', 'long', 'short', 'sbyte', 'byte', 'ushort', 'uint', 'ulong', 'float', 'double', 'decimal'].includes(target)) {
            return `${target}.Parse(${this.expr(e.expr)}, System.Globalization.CultureInfo.InvariantCulture)`
          }
        }
        return `((${this.resolveType(e.type)})(${this.expr(e.expr)}))`
      case 'array': {
        const elem = expected !== undefined && expected.startsWith('List<') && expected.endsWith('>')
          ? expected.slice(5, -1)
          : (e.elems.length > 0 ? this.arrayElemType(e.elems[0]) : null)
        if (elem === null) throw new CSharpUnsupported('数组字面量需要能推断的元素类型')
        if (e.elems.length === 0) return `new List<${elem}>()`
        return `new List<${elem}> { ${e.elems.map((x) => this.expr(x)).join(', ')} }`
      }
      case 'paren':
        return `(${this.expr(e.expr)})`
      case 'lambda': {
        this.emittedLambdas++
        const ps = e.params.map((p) => `${this.resolveType(p.type)} ${p.name}`).join(', ')
        const captures = this.suppressCapture ? [] : this.lambdaCaptures(e)
        const saved = this.captureAliases
        this.captureAliases = new Map(saved)
        const decls: string[] = []
        for (const name of captures) {
          const alias = `__cap${this.captureSeq++}`
          decls.push(`var ${alias} = ${name};`)
          this.captureAliases.set(name, alias)
        }
        try {
          if (e.body.kind === 'block') {
            const body = this.capture(() => this.emitStmt(e.body as Stmt))
            return `((${ps}) => { ${decls.join(' ')} ${body} })`
          }
          if (e.retType === '无') return `((${ps}) => { ${decls.join(' ')} ${this.exprStmt(e.body as Expr)}; })`
          const body = this.expr(e.body as Expr)
          return `((${ps}) => { ${decls.join(' ')} return ${body}; })`
        } finally {
          this.captureAliases = saved
        }
      }
    }
  }

  private capture(fn: () => void): string {
    const out = this.out
    const indent = this.indent
    const captured = this.captured
    this.out = []
    this.indent = 0
    this.captured = true
    try {
      fn()
      return this.out.join('\n')
    } finally {
      this.out = out
      this.indent = indent
      this.captured = captured
    }
  }

  /** 表达式语句不能带最外层括号：C# 只接受裸赋值、调用、自增自减等。 */
  private exprStmt(e: Expr): string {
    if (e.kind === 'assign') {
      if (e.value.kind === 'lambda') return this.assignLambda(e)
      return this.assignText(e)
    }
    if (e.kind === 'call') {
      if (e.callee.kind === 'member' && (e.callee.name === '添加' || e.callee.name === '插入') &&
          (this.exprType(e.callee.target) ?? '').startsWith('List<')) {
        const target = this.expr(e.callee.target)
        const type = this.exprType(e.callee.target)
        return `if (${target} == null) ${target} = new ${type}(); ${this.call(e)}`
      }
      if (e.callee.kind === 'member' && e.callee.name === '删除' && e.args.length === 1 &&
          (this.exprType(e.callee.target) ?? '').startsWith('List<')) {
        const target = this.expr(e.callee.target)
        return `${this.call(e)}; if (${target}.Count == 0) ${target} = null`
      }
      return this.call(e)
    }
    if (e.kind === 'postfix') return `${this.expr(e.operand)}${e.op}`
    if (e.kind === 'unary' && (e.op === '++' || e.op === '--')) {
      return `${e.op}${this.expr(e.operand)}`
    }
    return this.expr(e)
  }

  private initText(e: Expr, type: string): string {
    if (type === 'Csay十进制') {
      if (e.kind === 'float' || e.kind === 'int') return this.expr(e, 'Csay十进制')
      const valueType = this.exprType(e)
      if (valueType === 'Csay十进制') return this.expr(e)
      if (valueType === 'double' || valueType === 'float') return `Csay十进制.从双精度(${this.expr(e)})`
      return `Csay十进制.从长((long)(${this.expr(e)}))`
    }
    const value = this.expr(e, type)
    return ASSIGN_CASTS.has(type) ? `(${type})(${value})` : value
  }

  private lambdaCaptures(e: Expr & { kind: 'lambda' }): string[] {
    const names = new Set<string>()
    this.collectExprNames(e.body, names)
    return [...names].filter((name) => {
      if (e.params.some((p) => p.name === name)) return false
      const type = this.localTypes.get(name) ?? this.memberTypes.get(name)
      return type !== undefined && this.resolveType(type).startsWith('List<')
    })
  }

  private assignLambda(e: Expr & { kind: 'assign' }): string {
    const captures = this.lambdaCaptures(e.value as Expr & { kind: 'lambda' })
    if (captures.length === 0) return this.assignText(e)
    const saved = this.captureAliases
    this.captureAliases = new Map(saved)
    const decls: string[] = []
    for (const name of captures) {
      const alias = `__cap${this.captureSeq++}`
      decls.push(`var ${alias} = ${name};`)
      this.captureAliases.set(name, alias)
    }
    this.suppressCapture = true
    try {
      return `${decls.join(' ')} ${this.expr(e.target)} ${e.op} ${this.expr(e.value)}`
    } finally {
      this.suppressCapture = false
      this.captureAliases = saved
    }
  }

  private assignText(e: Expr & { kind: 'assign' }): string {
    const targetType = this.exprType(e.target)
    if (e.op !== '=' && targetType === 'Csay十进制') {
      const valueType = this.exprType(e.value)
      let v = this.expr(e.value)
      if (e.value.kind === 'float' || e.value.kind === 'int') v = this.expr(e.value, 'Csay十进制')
      else if (valueType === 'Csay十进制') { /* 已是十进制 */ }
      else if (valueType === 'double' || valueType === 'float') v = `Csay十进制.从双精度(${v})`
      else v = `Csay十进制.从长((long)(${v}))`
      return `${this.expr(e.target)} ${e.op} ${v}`
    }
    const type = e.op === '=' ? targetType : undefined
    const valueType = this.exprType(e.value)
    let value = this.expr(e.value)
    if (type === 'Csay十进制') {
      if (e.value.kind === 'float' || e.value.kind === 'int') {
        value = this.expr(e.value, 'Csay十进制')
      } else if (valueType === 'Csay十进制') {
        // 已经是十进制
      } else if (valueType === 'double' || valueType === 'float') {
        value = `Csay十进制.从双精度(${value})`
      } else {
        value = `Csay十进制.从长((long)(${value}))`
      }
    }
    const cast = type !== undefined && ASSIGN_CASTS.has(type) ? `(${type})(${value})` : value
    return `${this.expr(e.target)} ${e.op} ${cast}`
  }

  private call(e: Expr & { kind: 'call' }): string {
    if (e.callee.kind === 'member' && e.callee.unityAlias) {
      const alias = e.callee.unityAlias
      const args = e.args.map((arg, index) => {
        if (arg.kind === 'named') {
          const i = alias.params?.findIndex(param => param.name === arg.name) ?? -1
          const param = alias.params?.[i]
          return `${alias.nativeParams?.[i]}: ${this.arg(arg.value, param ? this.resolveType(param.type) : undefined)}`
        }
        const param = alias.params?.[index]
        return this.arg(arg, param ? this.resolveType(param.type) : undefined)
      })
      return this.unityMember(e.callee, alias, `(${args.join(', ')})`)
    }
    const fresh = this.fresh
    const emittedLambdas = this.emittedLambdas
    const rendered = e.args.map((a) => this.arg(a))
    let args = rendered
    const canReuse = () => fresh === this.fresh && emittedLambdas === this.emittedLambdas
    const typedArgs = (types: TypeRef[]): string[] => {
      // 带临时变量或 Lambda 的表达式在第二遍生成时可能依赖新的状态。
      const reuse = canReuse()
      return e.args.map((a, i) => this.arg(a, this.resolveType(types[i]), reuse ? args[i] : undefined))
    }
    if (e.callee.kind === 'name') {
      if (this.hotEntry && ['输入', '询问', '退出', '运行命令', '运行命令输出'].includes(e.callee.name)) {
        throw new CSharpUnsupported(`${e.sourceFile ?? this.hotEntry}:${e.line}:${e.col}：热重载模块不能调用「${e.callee.name}」。请由游戏组件处理输入、退出和外部进程。`)
      }
      if (e.callee.name === '取可空值') return `Csay运行时.取可空值(${args[0]})`
      const signatures = this.funcParams.get(e.callee.name)
      if (signatures !== undefined && signatures.length === 1 && signatures[0].length === e.args.length &&
          !e.args.some((a) => a.kind === 'named' || a.kind === 'byref')) {
        args = typedArgs(signatures[0])
      }
      const builtin = this.builtin(e.callee.name, args, e.args, canReuse() ? rendered : undefined)
      if (builtin !== null) return builtin
      return `${this.unityFunctionNames.get(e.callee.name) ?? e.callee.name}(${args.join(', ')})`
    }
    if (e.callee.kind === 'member') {
      const target = this.expr(e.callee.target)
      if (e.textQuery) return `Csay运行时.${e.callee.name}(${[target, ...args].join(', ')})`
      if (e.listQuery) {
        const fold = e.callee.name === '归并'
        const elem = this.listQueryElement(e.callee.target, e.args[fold ? 1 : 0], fold ? 1 : 0)
        const output = e.typeArgs?.[0] === undefined ? undefined : this.resolveType(e.typeArgs[0])
        const typeArgs = elem !== undefined && output !== undefined ? `<${elem}, ${output}>` : ''
        if (fold && output !== undefined) args[0] = this.arg(e.args[0], output)
        return `Csay运行时.${e.callee.name}${typeArgs}(${[target, ...args].join(', ')})`
      }
      if (this.isString(e.callee.target)) {
        if (e.callee.name === '切分') return `Csay运行时.切分(${target}, ${args[0]})`
        if (e.callee.name === '切分空白') return `Csay运行时.切分空白(${target})`
        if (e.callee.name === '替换') return `Csay运行时.替换文本(${target}, ${args[0]}, ${args[1]})`
        if (e.callee.name === '转大写') return `Csay运行时.转大写文本(${target})`
        if (e.callee.name === '转小写') return `Csay运行时.转小写文本(${target})`
        if (e.callee.name === '去除空白') return `Csay运行时.去除空白文本(${target})`
        if (e.callee.name === '转整数') return `int.Parse(${target}, System.Globalization.CultureInfo.InvariantCulture)`
        if (e.callee.name === '转长小数') return `double.Parse(${target}, System.Globalization.CultureInfo.InvariantCulture)`
        if (e.callee.name === '转浮点数') return `float.Parse(${target}, System.Globalization.CultureInfo.InvariantCulture)`
      }
      const coll = this.collectionType(e.callee.target)
      if (coll !== undefined && coll.startsWith('List<')) {
        const listHelpers: Record<string, string> = { '排序': '排序', '反转': '反转', '去重': '去重', '查找': '查找', '切片': '切片', '最大': '最大', '最小': '最小', '删除': '删除', '清空': '清空' }
        if (listHelpers[e.callee.name] !== undefined) return `Csay运行时.${listHelpers[e.callee.name]}(${[target, ...args].join(', ')})`
        if (e.callee.name === '长度') return `${target}.Count`
        if (e.callee.name === '含') return `${target}.Contains(${args[0]})`
        if (e.callee.name === '集合添加') return `Csay运行时.集合添加(${target}, ${args[0]})`
        if (e.callee.name === '入队' || e.callee.name === '入栈') return `${target}.Add(${args[0]})`
        if (e.callee.name === '出队' || e.callee.name === '出栈') return `Csay运行时.${e.callee.name}(${target})`
      }
      if (coll !== undefined && coll.startsWith('Dictionary<')) {
        if (e.callee.name === '含') return `Csay运行时.含(${[target, ...args].join(', ')})`
        if (e.callee.name === '条目') return `Csay运行时.条目(${target})`
        if (e.callee.name === '取值' || e.callee.name === '设置' || e.callee.name === '删除' || e.callee.name === '清空') {
          return `Csay运行时.${e.callee.name}(${[target, ...args].join(', ')})`
        }
      }
      if (e.callee.csayMethod) return this.emitMemberCall(e.callee, target, args, typedArgs)
      if (this.unity && e.callee.name === '设为激活') return `${target}.SetActive(${args.join(', ')})`
      if (this.unity && e.callee.name === '取变换') return `${target}.transform`
      if (this.unity && e.callee.name === '取名称') return `${target}.name`
      if (this.unity && e.callee.name === '设名称') return `${target}.name = ${args[0]}`
      if (this.unity && e.callee.name === '发送消息') return `${target}.SendMessage(${args[0]})`
      if (this.unity && e.callee.name === '发送消息上') return `${target}.SendMessageUpwards(${args[0]})`
      if (this.unity && e.callee.name === '广播消息') return `${target}.BroadcastMessage(${args[0]})`
      if (this.unity && e.callee.name === '取标签') return `${target}.tag`
      if (this.unity && e.callee.name === '设标签') return `${target}.tag = ${args[0]}`
      if (this.unity && e.callee.name === '取激活') return `${target}.activeSelf`
      if (this.unity && e.callee.name === '取层级激活') return `${target}.activeInHierarchy`
      if (this.unity && e.callee.name === '取层') return `${target}.layer`
      if (this.unity && e.callee.name === '设层') return `${target}.layer = ${args[0]}`
      if (this.unity && e.callee.name === '取静态') return `${target}.isStatic`
      if (this.unity && e.callee.name === '设静态') return `${target}.isStatic = ${args[0]}`
      if (this.unity && e.callee.name === '取实例ID') return `Unity运行时.取实例ID(${target})`
      if (this.unity && e.callee.name === '取实体ID') return `Unity运行时.取实体ID(${target})`
      if (this.unity && e.callee.name === '按名称查找子对象') return `${target}.transform.Find(${args[0]})?.gameObject`
      if (this.unity && e.callee.name === '比较标签') return `${target}.CompareTag(${args[0]})`
      if (this.unity && e.callee.name === '销毁') return `UnityEngine.Object.Destroy(${target})`
      if (this.unity && e.callee.name === '平移') return `${target}.Translate(${args[0]})`
      if (this.unity && e.callee.name === '看向') return `${target}.LookAt(${args[0]})`
      if (this.unity && e.callee.name === '旋转') return `${target}.Rotate(${args[0]})`
      if (this.unity && e.callee.name === '取刚体') return `${target}.GetComponent<Rigidbody>()`
      if (this.unity && e.callee.name === '取恒定力') return `${target}.GetComponent<ConstantForce>()`
      if (this.unity && e.callee.name === '取碰撞体') return `${target}.GetComponent<Collider>()`
      if (this.unity && e.callee.name === '取网格碰撞体') return `${target}.GetComponent<MeshCollider>()`
      if (this.unity && e.callee.name === '取格网') return `${target}.GetComponent<UnityEngine.Grid>()`
      if (this.unity && e.callee.name === '取瓦片地图') return `${target}.GetComponent<UnityEngine.Tilemaps.Tilemap>()`
      if (this.unity && e.callee.name === '取瓦片地图渲染器') return `${target}.GetComponent<UnityEngine.Tilemaps.TilemapRenderer>()`
      if (this.unity && e.callee.name === '取瓦片地图碰撞体') return `${target}.GetComponent<UnityEngine.Tilemaps.TilemapCollider2D>()`
      if (this.unity && e.callee.name === '取渲染器') return `${target}.GetComponent<Renderer>()`
      if (this.unity && e.callee.name === '取网格过滤器') return `${target}.GetComponent<MeshFilter>()`
      if (this.unity && e.callee.name === '取网格渲染器') return `${target}.GetComponent<MeshRenderer>()`
      if (this.unity && e.callee.name === '取蒙皮网格渲染器') return `${target}.GetComponent<SkinnedMeshRenderer>()`
      if (this.unity && e.callee.name === '取布料') return `${target}.GetComponent<UnityEngine.Cloth>()`
      if (this.unity && e.callee.name === '取反射探针组件') return `${target}.GetComponent<ReflectionProbe>()`
      if (this.unity && e.callee.name === '取画布渲染器') return `${target}.GetComponent<CanvasRenderer>()`
      if (this.unity && e.callee.name === '取动画器') return `${target}.GetComponent<Animator>()`
      if (this.unity && e.callee.name === '取音源') return `${target}.GetComponent<AudioSource>()`
      if (this.unity && e.callee.name === '取精灵渲染器') return `${target}.GetComponent<SpriteRenderer>()`
      if (this.unity && e.callee.name === '取粒子系统') return `${target}.GetComponent<ParticleSystem>()`
      if (this.unity && e.callee.name === '取线段渲染器') return `${target}.GetComponent<LineRenderer>()`
      if (this.unity && e.callee.name === '取轨迹渲染器') return `${target}.GetComponent<TrailRenderer>()`
      if (this.unity && e.callee.name === '取位置数量') return `${target}.positionCount`
      if (this.unity && e.callee.name === '设位置数量') return `${target}.positionCount = ${args[0]}`
      if (this.unity && e.callee.name === '取线段位置') return `${target}.GetPosition(${args[0]})`
      if (this.unity && e.callee.name === '设线段位置') return `${target}.SetPosition(${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '取起点宽度') return `${target}.startWidth`
      if (this.unity && e.callee.name === '设起点宽度') return `${target}.startWidth = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取终点宽度') return `${target}.endWidth`
      if (this.unity && e.callee.name === '设终点宽度') return `${target}.endWidth = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取起点颜色') return `${target}.startColor`
      if (this.unity && e.callee.name === '设起点颜色') return `${target}.startColor = ${args[0]}`
      if (this.unity && e.callee.name === '取终点颜色') return `${target}.endColor`
      if (this.unity && e.callee.name === '设终点颜色') return `${target}.endColor = ${args[0]}`
      if (this.unity && e.callee.name === '取使用世界空间') return `${target}.useWorldSpace`
      if (this.unity && e.callee.name === '设使用世界空间') return `${target}.useWorldSpace = ${args[0]}`
      if (this.unity && e.callee.name === '取粒子颜色随寿命') return `Unity运行时.取粒子颜色随寿命(${target})`
      if (this.unity && e.callee.name === '设粒子颜色随寿命') return `Unity运行时.设粒子颜色随寿命(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子颜色渐变') return `Unity运行时.取粒子颜色渐变(${target})`
      if (this.unity && e.callee.name === '设粒子颜色渐变') return `Unity运行时.设粒子颜色渐变(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子大小随寿命') return `Unity运行时.取粒子大小随寿命(${target})`
      if (this.unity && e.callee.name === '设粒子大小随寿命') return `Unity运行时.设粒子大小随寿命(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子大小曲线') return `Unity运行时.取粒子大小曲线(${target})`
      if (this.unity && e.callee.name === '设粒子大小曲线') return `Unity运行时.设粒子大小曲线(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取颜色渐变') return `${target}.colorGradient`
      if (this.unity && e.callee.name === '设颜色渐变') return `${target}.colorGradient = ${args[0]}`
      if (this.unity && e.callee.name === '取颜色键数量') return `${target}.colorKeys.Length`
      if (this.unity && e.callee.name === '取颜色键颜色') return `${target}.colorKeys[${args[0]}].color`
      if (this.unity && e.callee.name === '取颜色键时间') return `${target}.colorKeys[${args[0]}].time`
      if (this.unity && e.callee.name === '取透明键数量') return `${target}.alphaKeys.Length`
      if (this.unity && e.callee.name === '取透明键透明') return `${target}.alphaKeys[${args[0]}].alpha`
      if (this.unity && e.callee.name === '取透明键时间') return `${target}.alphaKeys[${args[0]}].time`
      if (this.unity && e.callee.name === '设颜色键') return `Unity运行时.设渐变颜色键(${target}, ${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '设透明键') return `Unity运行时.设渐变透明键(${target}, ${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '取渐变模式') return `${target}.mode`
      if (this.unity && e.callee.name === '设渐变模式') return `${target}.mode = ${args[0]}`
      if (this.unity && e.callee.name === '取线段循环') return `${target}.loop`
      if (this.unity && e.callee.name === '设线段循环') return `${target}.loop = ${args[0]}`
      if (this.unity && e.callee.name === '取线段宽度曲线') return `${target}.widthCurve`
      if (this.unity && e.callee.name === '设线段宽度曲线') return `${target}.widthCurve = ${args[0]}`
      if (this.unity && e.callee.name === '取线段角顶点数') return `${target}.numCornerVertices`
      if (this.unity && e.callee.name === '设线段角顶点数') return `${target}.numCornerVertices = ${args[0]}`
      if (this.unity && e.callee.name === '取线段端顶点数') return `${target}.numCapVertices`
      if (this.unity && e.callee.name === '设线段端顶点数') return `${target}.numCapVertices = ${args[0]}`
      if (this.unity && e.callee.name === '取宽度倍数') return `${target}.widthMultiplier`
      if (this.unity && e.callee.name === '设宽度倍数') return `${target}.widthMultiplier = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取纹理模式') return `${target}.textureMode`
      if (this.unity && e.callee.name === '设纹理模式') return `${target}.textureMode = ${args[0]}`
      if (this.unity && e.callee.name === '取线段对齐') return `${target}.alignment`
      if (this.unity && e.callee.name === '设线段对齐') return `${target}.alignment = ${args[0]}`
      if (this.unity && e.callee.name === '取阴影偏差') return `${target}.shadowBias`
      if (this.unity && e.callee.name === '设阴影偏差') return `${target}.shadowBias = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取生成光照数据') return `${target}.generateLightingData`
      if (this.unity && e.callee.name === '设生成光照数据') return `${target}.generateLightingData = ${args[0]}`
      if (this.unity && e.callee.name === '取轨迹位置数量') return `${target}.positionCount`
      if (this.unity && e.callee.name === '取轨迹位置') return `${target}.GetPosition(${args[0]})`
      if (this.unity && e.callee.name === '取轨迹时间') return `${target}.time`
      if (this.unity && e.callee.name === '设轨迹时间') return `${target}.time = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取轨迹发射') return `${target}.emitting`
      if (this.unity && e.callee.name === '设轨迹发射') return `${target}.emitting = ${args[0]}`
      if (this.unity && e.callee.name === '取最小顶点距离') return `${target}.minVertexDistance`
      if (this.unity && e.callee.name === '设最小顶点距离') return `${target}.minVertexDistance = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取轨迹对齐') return `${target}.alignment`
      if (this.unity && e.callee.name === '设轨迹对齐') return `${target}.alignment = ${args[0]}`
      if (this.unity && e.callee.name === '取轨迹纹理模式') return `${target}.textureMode`
      if (this.unity && e.callee.name === '设轨迹纹理模式') return `${target}.textureMode = ${args[0]}`
      if (this.unity && e.callee.name === '取轨迹角顶点数') return `${target}.numCornerVertices`
      if (this.unity && e.callee.name === '设轨迹角顶点数') return `${target}.numCornerVertices = ${args[0]}`
      if (this.unity && e.callee.name === '取轨迹端顶点数') return `${target}.numCapVertices`
      if (this.unity && e.callee.name === '设轨迹端顶点数') return `${target}.numCapVertices = ${args[0]}`
      if (this.unity && e.callee.name === '取自动销毁') return `${target}.autodestruct`
      if (this.unity && e.callee.name === '设自动销毁') return `${target}.autodestruct = ${args[0]}`
      if (this.unity && e.callee.name === '取时间倍数') return `${target}.timeMultiplier`
      if (this.unity && e.callee.name === '设时间倍数') return `${target}.timeMultiplier = (float)(${args[0]})`
      if (this.unity && e.callee.name === '清除轨迹') return `${target}.Clear()`
      if (this.unity && e.callee.name === '取风模式') return `${target}.mode`
      if (this.unity && e.callee.name === '设风模式') return `${target}.mode = ${args[0]}`
      if (this.unity && e.callee.name === '取主风力') return `${target}.windMain`
      if (this.unity && e.callee.name === '设主风力') return `${target}.windMain = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取湍流') return `${target}.windTurbulence`
      if (this.unity && e.callee.name === '设湍流') return `${target}.windTurbulence = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取脉冲幅度') return `${target}.windPulseMagnitude`
      if (this.unity && e.callee.name === '设脉冲幅度') return `${target}.windPulseMagnitude = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取脉冲频率') return `${target}.windPulseFrequency`
      if (this.unity && e.callee.name === '设脉冲频率') return `${target}.windPulseFrequency = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取行高') return `${target}.lineHeight`
      if (this.unity && e.callee.name === '取动态字体') return `${target}.dynamic`
      if (this.unity && e.callee.name === '设动态字体') return `${target}.dynamic = ${args[0]}`
      if (this.unity && e.callee.name === '取剔除透明') return `${target}.cullTransparentMesh`
      if (this.unity && e.callee.name === '设剔除透明') return `${target}.cullTransparentMesh = ${args[0]}`
      if (this.unity && e.callee.name === '取材质') return `${target}.material`
      if (this.unity && e.callee.name === '设材质') return `${target}.material = ${args[0]}`
      if (this.unity && e.callee.name === '取纹理') return `${target}.texture`
      if (this.unity && e.callee.name === '设纹理') return `${target}.texture = ${args[0]}`
      if (this.unity && e.callee.name === '取共享材质') return `${target}.sharedMaterial`
      if (this.unity && e.callee.name === '设共享材质') return `${target}.sharedMaterial = ${args[0]}`
      if (this.unity && e.callee.name === '取材质槽数量') return `${target}.sharedMaterials.Length`
      if (this.unity && e.callee.name === '取材质槽') return `${target}.sharedMaterials[${args[0]}]`
      if (this.unity && e.callee.name === '设材质槽') return `Unity运行时.设材质槽(${target}, ${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '设属性块') return `${target}.SetPropertyBlock(${args[0]})`
      if (this.unity && e.callee.name === '取属性块') return `${target}.GetPropertyBlock(${args[0]})`
      if (this.unity && e.callee.name === '清除属性') return `${target}.Clear()`
      if (this.unity && e.callee.name === '取属性浮点') return `${target}.GetFloat(${args[0]})`
      if (this.unity && e.callee.name === '设属性浮点') return `${target}.SetFloat(${args[0]}, (float)(${args[1]}))`
      if (this.unity && e.callee.name === '取属性颜色') return `${target}.GetColor(${args[0]})`
      if (this.unity && e.callee.name === '设属性颜色') return `${target}.SetColor(${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '取属性向量') return `${target}.GetVector(${args[0]})`
      if (this.unity && e.callee.name === '设属性向量') return `${target}.SetVector(${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '取属性纹理') return `${target}.GetTexture(${args[0]})`
      if (this.unity && e.callee.name === '设属性纹理') return `${target}.SetTexture(${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '取阴影投射') return `${target}.shadowCastingMode`
      if (this.unity && e.callee.name === '设阴影投射') return `${target}.shadowCastingMode = ${args[0]}`
      if (this.unity && e.callee.name === '取光照探针') return `${target}.lightProbeUsage`
      if (this.unity && e.callee.name === '设光照探针') return `${target}.lightProbeUsage = ${args[0]}`
      if (this.unity && e.callee.name === '取反射探针') return `${target}.reflectionProbeUsage`
      if (this.unity && e.callee.name === '设反射探针') return `${target}.reflectionProbeUsage = ${args[0]}`
      if (this.unity && e.callee.name === '取光照探针用法') return `${target}.lightProbeUsage`
      if (this.unity && e.callee.name === '设光照探针用法') return `${target}.lightProbeUsage = ${args[0]}`
      if (this.unity && e.callee.name === '取反射探针用法') return `${target}.reflectionProbeUsage`
      if (this.unity && e.callee.name === '设反射探针用法') return `${target}.reflectionProbeUsage = ${args[0]}`
      if (this.unity && e.callee.name === '取接收阴影') return `${target}.receiveShadows`
      if (this.unity && e.callee.name === '设接收阴影') return `${target}.receiveShadows = ${args[0]}`
      if (this.unity && e.callee.name === '取排序顺序') return `${target}.sortingOrder`
      if (this.unity && e.callee.name === '设排序顺序') return `${target}.sortingOrder = ${args[0]}`
      if (this.unity && e.callee.name === '取包围盒中心') return `${target}.bounds.center`
      if (this.unity && e.callee.name === '取包围盒尺寸') return `${target}.bounds.size`
      if (this.unity && e.callee.name === '取包围盒最小') return `${target}.bounds.min`
      if (this.unity && e.callee.name === '取包围盒最大') return `${target}.bounds.max`
      if (this.unity && e.callee.name === '取主纹理') return `${target}.mainTexture`
      if (this.unity && e.callee.name === '设主纹理') return `${target}.mainTexture = ${args[0]}`
      if (this.unity && e.callee.name === '取主纹理偏移') return `${target}.mainTextureOffset`
      if (this.unity && e.callee.name === '设主纹理偏移') return `${target}.mainTextureOffset = ${args[0]}`
      if (this.unity && e.callee.name === '取主纹理缩放') return `${target}.mainTextureScale`
      if (this.unity && e.callee.name === '设主纹理缩放') return `${target}.mainTextureScale = ${args[0]}`
      if (this.unity && e.callee.name === '取着色器') return `${target}.shader`
      if (this.unity && e.callee.name === '设着色器') return `${target}.shader = ${args[0]}`
      if (this.unity && e.callee.name === '取接触偏移') return `${target}.contactOffset`
      if (this.unity && e.callee.name === '设接触偏移') return `${target}.contactOffset = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取提供接触') return `${target}.providesContacts`
      if (this.unity && e.callee.name === '设提供接触') return `${target}.providesContacts = ${args[0]}`
      if (this.unity && e.callee.name === '取包围盒') return `${target}.bounds`
      if (this.unity && e.callee.name === '取最近点包围盒') return `${target}.ClosestPointOnBounds(${args[0]})`
      if (this.unity && e.callee.name === '取附加刚体') return `${target}.attachedRigidbody`
      if (this.unity && e.callee.name === '取物理材质2D') return `${target}.sharedMaterial`
      if (this.unity && e.callee.name === '设物理材质2D') return `${target}.sharedMaterial = ${args[0]}`
      if (this.unity && e.callee.name === '取物理材质实例2D') return `${target}.material`
      if (this.unity && e.callee.name === '设物理材质实例2D') return `${target}.material = ${args[0]}`
      if (this.unity && e.callee.name === '取密度2D') return `${target}.density`
      if (this.unity && e.callee.name === '设密度2D') return `${target}.density = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取被复合使用2D') return `${target}.usedByComposite`
      if (this.unity && e.callee.name === '设被复合使用2D') return `${target}.usedByComposite = ${args[0]}`
      if (this.unity && e.callee.name === '取被效应器使用2D') return `${target}.usedByEffector`
      if (this.unity && e.callee.name === '设被效应器使用2D') return `${target}.usedByEffector = ${args[0]}`
      if (this.unity && e.callee.name === '取附加刚体2D') return `${target}.attachedRigidbody`
      if (this.unity && e.callee.name === '取包围盒2D') return `${target}.bounds`
      if (this.unity && e.callee.name === '取最近点2D') return `${target}.ClosestPoint(${args[0]})`
      if (this.unity && e.callee.name === '取偏移2D') return `${target}.offset`
      if (this.unity && e.callee.name === '设偏移2D') return `${target}.offset = ${args[0]}`
      if (this.unity && e.callee.name === '取使用碰撞遮罩') return `${target}.useColliderMask`
      if (this.unity && e.callee.name === '设使用碰撞遮罩') return `${target}.useColliderMask = ${args[0]}`
      if (this.unity && e.callee.name === '取碰撞遮罩2D') return `${target}.colliderMask`
      if (this.unity && e.callee.name === '设碰撞遮罩2D') return `${target}.colliderMask = ${args[0]}`
      if (this.unity && e.callee.name === '取单向') return `${target}.useOneWay`
      if (this.unity && e.callee.name === '设单向') return `${target}.useOneWay = ${args[0]}`
      if (this.unity && e.callee.name === '取单向分组') return `${target}.useOneWayGrouping`
      if (this.unity && e.callee.name === '设单向分组') return `${target}.useOneWayGrouping = ${args[0]}`
      if (this.unity && e.callee.name === '取表面弧') return `${target}.surfaceArc`
      if (this.unity && e.callee.name === '设表面弧') return `${target}.surfaceArc = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取侧摩擦') return `${target}.useSideFriction`
      if (this.unity && e.callee.name === '设侧摩擦') return `${target}.useSideFriction = ${args[0]}`
      if (this.unity && e.callee.name === '取侧反弹') return `${target}.useSideBounce`
      if (this.unity && e.callee.name === '设侧反弹') return `${target}.useSideBounce = ${args[0]}`
      if (this.unity && e.callee.name === '取侧弧') return `${target}.sideArc`
      if (this.unity && e.callee.name === '设侧弧') return `${target}.sideArc = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取旋转偏移') return `${target}.rotationalOffset`
      if (this.unity && e.callee.name === '设旋转偏移') return `${target}.rotationalOffset = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取力角度') return `${target}.forceAngle`
      if (this.unity && e.callee.name === '设力角度') return `${target}.forceAngle = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取力大小') return `${target}.forceMagnitude`
      if (this.unity && e.callee.name === '设力大小') return `${target}.forceMagnitude = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取力变化') return `${target}.forceVariation`
      if (this.unity && e.callee.name === '设力变化') return `${target}.forceVariation = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取使用全局角度') return `${target}.useGlobalAngle`
      if (this.unity && e.callee.name === '设使用全局角度') return `${target}.useGlobalAngle = ${args[0]}`
      if (this.unity && e.callee.name === '取力目标') return `${target}.forceTarget`
      if (this.unity && e.callee.name === '设力目标') return `${target}.forceTarget = ${args[0]}`
      if (this.unity && e.callee.name === '取距离缩放') return `${target}.distanceScale`
      if (this.unity && e.callee.name === '设距离缩放') return `${target}.distanceScale = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取力来源') return `${target}.forceSource`
      if (this.unity && e.callee.name === '设力来源') return `${target}.forceSource = ${args[0]}`
      if (this.unity && e.callee.name === '取表面高度') return `${target}.surfaceLevel`
      if (this.unity && e.callee.name === '设表面高度') return `${target}.surfaceLevel = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取浮力密度') return `${target}.density`
      if (this.unity && e.callee.name === '设浮力密度') return `${target}.density = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取线性阻力') return `${target}.linearDrag`
      if (this.unity && e.callee.name === '设线性阻力') return `${target}.linearDrag = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取浮力角度') return `${target}.flowAngle`
      if (this.unity && e.callee.name === '设浮力角度') return `${target}.flowAngle = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取浮力大小') return `${target}.flowMagnitude`
      if (this.unity && e.callee.name === '设浮力大小') return `${target}.flowMagnitude = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取浮力变化') return `${target}.flowVariation`
      if (this.unity && e.callee.name === '设浮力变化') return `${target}.flowVariation = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取表面速度') return `${target}.speed`
      if (this.unity && e.callee.name === '设表面速度') return `${target}.speed = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取速度变化') return `${target}.speedVariation`
      if (this.unity && e.callee.name === '设速度变化') return `${target}.speedVariation = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取力缩放') return `${target}.forceScale`
      if (this.unity && e.callee.name === '设力缩放') return `${target}.forceScale = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取使用接触力') return `${target}.useContactForce`
      if (this.unity && e.callee.name === '设使用接触力') return `${target}.useContactForce = ${args[0]}`
      if (this.unity && e.callee.name === '取使用摩擦') return `${target}.useFriction`
      if (this.unity && e.callee.name === '设使用摩擦') return `${target}.useFriction = ${args[0]}`
      if (this.unity && e.callee.name === '取使用反弹') return `${target}.useBounce`
      if (this.unity && e.callee.name === '设使用反弹') return `${target}.useBounce = ${args[0]}`
      if (this.unity && e.callee.name === '取形状数量2D') return `${target}.shapeCount`
      if (this.unity && e.callee.name === '取摩擦') return `${target}.friction`
      if (this.unity && e.callee.name === '设摩擦') return `${target}.friction = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取弹力') return `${target}.bounciness`
      if (this.unity && e.callee.name === '设弹力') return `${target}.bounciness = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取渲染队列') return `${target}.renderQueue`
      if (this.unity && e.callee.name === '设渲染队列') return `${target}.renderQueue = ${args[0]}`
      if (this.unity && e.callee.name === '取材质浮点') return `${target}.GetFloat(${args[0]})`
      if (this.unity && e.callee.name === '设材质浮点') return `${target}.SetFloat(${args[0]}, (float)(${args[1]}))`
      if (this.unity && e.callee.name === '取材质颜色') return `${target}.GetColor(${args[0]})`
      if (this.unity && e.callee.name === '设材质颜色') return `${target}.SetColor(${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '取材质向量') return `${target}.GetVector(${args[0]})`
      if (this.unity && e.callee.name === '设材质向量') return `${target}.SetVector(${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '取材质纹理') return `${target}.GetTexture(${args[0]})`
      if (this.unity && e.callee.name === '设材质纹理') return `${target}.SetTexture(${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '取材质关键字启用') return `${target}.IsKeywordEnabled(${args[0]})`
      if (this.unity && e.callee.name === '启用材质关键字') return `${target}.EnableKeyword(${args[0]})`
      if (this.unity && e.callee.name === '禁用材质关键字') return `${target}.DisableKeyword(${args[0]})`
      if (this.unity && e.callee.name === '取宽度') return `${target}.width`
      if (this.unity && e.callee.name === '取纹理宽度') return `${target}.width`
      if (this.unity && e.callee.name === '取纹理高度') return `${target}.height`
      if (this.unity && e.callee.name === '取纹理过滤模式') return `${target}.filterMode`
      if (this.unity && e.callee.name === '设纹理过滤模式') return `${target}.filterMode = ${args[0]}`
      if (this.unity && e.callee.name === '取纹理环绕模式') return `${target}.wrapMode`
      if (this.unity && e.callee.name === '设纹理环绕模式') return `${target}.wrapMode = ${args[0]}`
      if (this.unity && e.callee.name === '取纹理各向异性') return `${target}.anisoLevel`
      if (this.unity && e.callee.name === '设纹理各向异性') return `${target}.anisoLevel = ${args[0]}`
      if (this.unity && e.callee.name === '取过滤模式') return `${target}.filterMode`
      if (this.unity && e.callee.name === '设过滤模式') return `${target}.filterMode = ${args[0]}`
      if (this.unity && e.callee.name === '取环绕模式') return `${target}.wrapMode`
      if (this.unity && e.callee.name === '设环绕模式') return `${target}.wrapMode = ${args[0]}`
      if (this.unity && e.callee.name === '取各向异性') return `${target}.anisoLevel`
      if (this.unity && e.callee.name === '设各向异性') return `${target}.anisoLevel = ${args[0]}`
      if (this.unity && e.callee.name === '取纹理可读') return `${target}.isReadable`
      if (this.unity && e.callee.name === '取Mipmap数量') return `${target}.mipmapCount`
      if (this.unity && e.callee.name === '取纹理格式') return `(int)(${target}.format)`
      if (this.unity && e.callee.name === '生成Mipmaps') return `${target}.GenerateMipmaps()`
      if (this.unity && e.callee.name === '取渲染纹理格式') return `${target}.format`
      if (this.unity && e.callee.name === '取渲染纹理深度') return `${target}.depth`
      if (this.unity && e.callee.name === '设渲染纹理深度') return `${target}.depth = (int)(${args[0]})`
      if (this.unity && e.callee.name === '取渲染纹理抗锯齿') return `${target}.antiAliasing`
      if (this.unity && e.callee.name === '设渲染纹理抗锯齿') return `${target}.antiAliasing = (int)(${args[0]})`
      if (this.unity && e.callee.name === '取使用MipMap') return `${target}.useMipMap`
      if (this.unity && e.callee.name === '设使用MipMap') return `${target}.useMipMap = ${args[0]}`
      if (this.unity && e.callee.name === '取启用随机写入') return `${target}.enableRandomWrite`
      if (this.unity && e.callee.name === '设启用随机写入') return `${target}.enableRandomWrite = ${args[0]}`
      if (this.unity && e.callee.name === '取渲染纹理有效') return `${target}.IsCreated()`
      if (this.unity && e.callee.name === '创建渲染纹理') return `${target}.Create()`
      if (this.unity && e.callee.name === '释放渲染纹理') return `${target}.Release()`
      if (this.unity && e.callee.name === '取纹理像素') return `Unity运行时.取纹理像素(${target})`
      if (this.unity && e.callee.name === '设纹理像素') return `Unity运行时.设纹理像素(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取纹理像素点') return `${target}.GetPixel(${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '设纹理像素点') return `${target}.SetPixel(${args[0]}, ${args[1]}, ${args[2]})`
      if (this.unity && e.callee.name === '应用纹理') return `${target}.Apply()`
      if (this.unity && e.callee.name === '取角色控制器') return `${target}.GetComponent<CharacterController>()`
      if (this.unity && e.callee.name === '取关节体') return `${target}.GetComponent<UnityEngine.ArticulationBody>()`
      if (this.unity && e.callee.name === '取细节层次组') return `${target}.GetComponent<UnityEngine.LODGroup>()`
      if (this.unity && e.callee.name === '取导航代理') return `${target}.GetComponent<UnityEngine.AI.NavMeshAgent>()`
      if (this.unity && e.callee.name === '取导航障碍') return `${target}.GetComponent<UnityEngine.AI.NavMeshObstacle>()`
      if (this.unity && e.callee.name === '取地形') return `${target}.GetComponent<UnityEngine.Terrain>()`
      if (this.unity && e.callee.name === '取地形碰撞体') return `${target}.GetComponent<UnityEngine.TerrainCollider>()`
      if (this.unity && e.callee.name === '取风区') return `${target}.GetComponent<UnityEngine.WindZone>()`
      if (this.unity && e.callee.name === '取天空盒') return `${target}.GetComponent<UnityEngine.Skybox>()`
      if (this.unity && e.callee.name === '取刚体2D') return `${target}.GetComponent<Rigidbody2D>()`
      if (this.unity && e.callee.name === '取碰撞体2D') return `${target}.GetComponent<Collider2D>()`
      if (this.unity && e.callee.name === '取盒碰撞体2D') return `${target}.GetComponent<BoxCollider2D>()`
      if (this.unity && e.callee.name === '取圆碰撞体2D') return `${target}.GetComponent<CircleCollider2D>()`
      if (this.unity && e.callee.name === '取边碰撞体2D') return `${target}.GetComponent<EdgeCollider2D>()`
      if (this.unity && e.callee.name === '取胶囊碰撞体2D') return `${target}.GetComponent<CapsuleCollider2D>()`
      if (this.unity && e.callee.name === '取多边形碰撞体2D') return `${target}.GetComponent<PolygonCollider2D>()`
      if (this.unity && e.callee.name === '取复合碰撞体2D') return `${target}.GetComponent<CompositeCollider2D>()`
      if (this.unity && e.callee.name === '取效应器2D') return `${target}.GetComponent<Effector2D>()`
      if (this.unity && e.callee.name === '取平台效应器2D') return `${target}.GetComponent<PlatformEffector2D>()`
      if (this.unity && e.callee.name === '取区域效应器2D') return `${target}.GetComponent<AreaEffector2D>()`
      if (this.unity && e.callee.name === '取点效应器2D') return `${target}.GetComponent<PointEffector2D>()`
      if (this.unity && e.callee.name === '取浮力效应器2D') return `${target}.GetComponent<BuoyancyEffector2D>()`
      if (this.unity && e.callee.name === '取表面效应器2D') return `${target}.GetComponent<SurfaceEffector2D>()`
      if (this.unity && e.callee.name === '取灯光') return `${target}.GetComponent<Light>()`
      if (this.unity && e.callee.name === '取画布组') return `${target}.GetComponent<CanvasGroup>()`
      if (this.unity && e.callee.name === '取画布') return `${target}.GetComponent<Canvas>()`
      if (this.unity && e.callee.name === '取画布缩放器') return `${target}.GetComponent<UnityEngine.UI.CanvasScaler>()`
      if (this.unity && e.callee.name === '取布局元素') return `${target}.GetComponent<UnityEngine.UI.LayoutElement>()`
      if (this.unity && e.callee.name === '取网格布局组') return `${target}.GetComponent<UnityEngine.UI.GridLayoutGroup>()`
      if (this.unity && e.callee.name === '取垂直布局组') return `${target}.GetComponent<UnityEngine.UI.VerticalLayoutGroup>()`
      if (this.unity && e.callee.name === '取水平布局组') return `${target}.GetComponent<UnityEngine.UI.HorizontalLayoutGroup>()`
      if (this.unity && e.callee.name === '取内容尺寸适配器') return `${target}.GetComponent<UnityEngine.UI.ContentSizeFitter>()`
      if (this.unity && e.callee.name === '取宽高比适配器') return `${target}.GetComponent<UnityEngine.UI.AspectRatioFitter>()`
      if (this.unity && e.callee.name === '取当前选中对象') return `${target}.currentSelectedGameObject`
      if (this.unity && e.callee.name === '取首先选中对象') return `${target}.firstSelectedGameObject`
      if (this.unity && e.callee.name === '设当前选中对象') return `${target}.SetSelectedGameObject(${args[0]})`
      if (this.unity && e.callee.name === '设首先选中对象') return `${target}.firstSelectedGameObject = ${args[0]}`
      if (this.unity && e.callee.name === '取发送导航事件') return `${target}.sendNavigationEvents`
      if (this.unity && e.callee.name === '设发送导航事件') return `${target}.sendNavigationEvents = ${args[0]}`
      if (this.unity && e.callee.name === '取像素拖动阈值') return `${target}.pixelDragThreshold`
      if (this.unity && e.callee.name === '设像素拖动阈值') return `${target}.pixelDragThreshold = ${args[0]}`
      if (this.unity && e.callee.name === '取图形射线投射器') return `${target}.GetComponent<UnityEngine.UI.GraphicRaycaster>()`
      if (this.unity && e.callee.name === '取矩形变换') return `${target}.GetComponent<RectTransform>()`
      if (this.unity && e.callee.name === '取盒碰撞体') return `${target}.GetComponent<BoxCollider>()`
      if (this.unity && e.callee.name === '取球碰撞体') return `${target}.GetComponent<SphereCollider>()`
      if (this.unity && e.callee.name === '取胶囊碰撞体') return `${target}.GetComponent<CapsuleCollider>()`
      if (this.unity && e.callee.name === '取轮碰撞体') return `${target}.GetComponent<WheelCollider>()`
      if (this.unity && e.callee.name === '取关节') return `${target}.GetComponent<Joint>()`
      if (this.unity && e.callee.name === '取铰链关节') return `${target}.GetComponent<HingeJoint>()`
      if (this.unity && e.callee.name === '取弹簧关节') return `${target}.GetComponent<SpringJoint>()`
      if (this.unity && e.callee.name === '取固定关节') return `${target}.GetComponent<FixedJoint>()`
      if (this.unity && e.callee.name === '取角色关节') return `${target}.GetComponent<UnityEngine.CharacterJoint>()`
      if (this.unity && e.callee.name === '取可配置关节') return `${target}.GetComponent<UnityEngine.ConfigurableJoint>()`
      if (this.unity && e.callee.name === '取关节2D') return `${target}.GetComponent<Joint2D>()`
      if (this.unity && e.callee.name === '取距离关节2D') return `${target}.GetComponent<DistanceJoint2D>()`
      if (this.unity && e.callee.name === '取弹簧关节2D') return `${target}.GetComponent<SpringJoint2D>()`
      if (this.unity && e.callee.name === '取铰链关节2D') return `${target}.GetComponent<HingeJoint2D>()`
      if (this.unity && e.callee.name === '取滑动关节2D') return `${target}.GetComponent<SliderJoint2D>()`
      if (this.unity && e.callee.name === '取车轮关节2D') return `${target}.GetComponent<WheelJoint2D>()`
      if (this.unity && e.callee.name === '取固定关节2D') return `${target}.GetComponent<FixedJoint2D>()`
      if (this.unity && e.callee.name === '屏幕转世界') return `${target}.ScreenToWorldPoint(${args[0]})`
      if (this.unity && e.callee.name === '屏幕射线') return `${target}.ScreenPointToRay(${args[0]})`
      if (this.unity && e.callee.name === '视口转世界') return `${target}.ViewportToWorldPoint(${args[0]})`
      if (this.unity && e.callee.name === '世界转视口') return `${target}.WorldToViewportPoint(${args[0]})`
      if (this.unity && e.callee.name === '视口转屏幕') return `${target}.ViewportToScreenPoint(${args[0]})`
      if (this.unity && e.callee.name === '屏幕转视口') return `${target}.ScreenToViewportPoint(${args[0]})`
      if (this.unity && e.callee.name === '取起点') return `${target}.origin`
      if (this.unity && e.callee.name === '取方向') return `${target}.direction`
      if (this.unity && e.callee.name === '取视野') return `${target}.fieldOfView`
      if (this.unity && e.callee.name === '设视野') return `${target}.fieldOfView = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取正交') return `${target}.orthographic`
      if (this.unity && e.callee.name === '设正交') return `${target}.orthographic = ${args[0]}`
      if (this.unity && e.callee.name === '取正交尺寸') return `${target}.orthographicSize`
      if (this.unity && e.callee.name === '设正交尺寸') return `${target}.orthographicSize = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取使用物理属性') return `${target}.usePhysicalProperties`
      if (this.unity && e.callee.name === '设使用物理属性') return `${target}.usePhysicalProperties = ${args[0]}`
      if (this.unity && e.callee.name === '取焦距') return `${target}.focalLength`
      if (this.unity && e.callee.name === '设焦距') return `${target}.focalLength = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取传感器尺寸') return `${target}.sensorSize`
      if (this.unity && e.callee.name === '设传感器尺寸') return `${target}.sensorSize = ${args[0]}`
      if (this.unity && e.callee.name === '取镜头移位') return `${target}.lensShift`
      if (this.unity && e.callee.name === '设镜头移位') return `${target}.lensShift = ${args[0]}`
      if (this.unity && e.callee.name === '取挡板适配') return `${target}.gateFit`
      if (this.unity && e.callee.name === '设挡板适配') return `${target}.gateFit = ${args[0]}`
      if (this.unity && e.callee.name === '取相机类型') return `${target}.cameraType`
      if (this.unity && e.callee.name === '设相机类型') return `${target}.cameraType = ${args[0]}`
      if (this.unity && e.callee.name === '取允许动态分辨率') return `${target}.allowDynamicResolution`
      if (this.unity && e.callee.name === '设允许动态分辨率') return `${target}.allowDynamicResolution = ${args[0]}`
      if (this.unity && e.callee.name === '取背景色') return `${target}.backgroundColor`
      if (this.unity && e.callee.name === '设背景色') return `${target}.backgroundColor = ${args[0]}`
      if (this.unity && e.callee.name === '取深度') return `${target}.depth`
      if (this.unity && e.callee.name === '设深度') return `${target}.depth = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取近裁剪') return `${target}.nearClipPlane`
      if (this.unity && e.callee.name === '设近裁剪') return `${target}.nearClipPlane = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取远裁剪') return `${target}.farClipPlane`
      if (this.unity && e.callee.name === '设远裁剪') return `${target}.farClipPlane = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取宽高比') return `Unity运行时.取宽高比(${target})`
      if (this.unity && e.callee.name === '设相机宽高比') return `${target}.aspect = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取相机目标显示') return `${target}.targetDisplay`
      if (this.unity && e.callee.name === '设相机目标显示') return `${target}.targetDisplay = ${args[0]}`
      if (this.unity && e.callee.name === '取像素宽度') return `${target}.pixelWidth`
      if (this.unity && e.callee.name === '取像素高度') return `${target}.pixelHeight`
      if (this.unity && e.callee.name === '取遮罩') return `${target}.cullingMask`
      if (this.unity && e.callee.name === '设遮罩') return `${target}.cullingMask = ${args[0]}`
      if (this.unity && e.callee.name === '取清除标志') return `${target}.clearFlags`
      if (this.unity && e.callee.name === '设清除标志') return `${target}.clearFlags = ${args[0]}`
      if (this.unity && e.callee.name === '世界转屏幕') return `${target}.WorldToScreenPoint(${args[0]})`
      if (this.unity && e.callee.name === '取文本组件') return `${target}.GetComponent<UnityEngine.UI.Text>()`
      if (this.unity && e.callee.name === '取文本网格') return `${target}.GetComponent<TextMesh>()`
      if (this.unity && e.callee.name === '取按钮组件') return `${target}.GetComponent<UnityEngine.UI.Button>()`
      if (this.unity && e.callee.name === '取遮罩组件') return `${target}.GetComponent<UnityEngine.UI.Mask>()`
      if (this.unity && e.callee.name === '取矩形遮罩组件') return `${target}.GetComponent<UnityEngine.UI.RectMask2D>()`
      if (this.unity && e.callee.name === '取图像') return `${target}.GetComponent<UnityEngine.UI.Image>()`
      if (this.unity && e.callee.name === '取原始图像') return `${target}.GetComponent<UnityEngine.UI.RawImage>()`
      if (this.unity && e.callee.name === '取视频播放器') return `${target}.GetComponent<UnityEngine.Video.VideoPlayer>()`
      if (this.unity && e.callee.name === '取排序组') return `${target}.GetComponent<UnityEngine.Rendering.SortingGroup>()`
      if (this.unity && e.callee.name === '播放视频') return `${target}.Play()`
      if (this.unity && e.callee.name === '暂停视频') return `${target}.Pause()`
      if (this.unity && e.callee.name === '停止视频') return `${target}.Stop()`
      if (this.unity && e.callee.name === '取视频片段') return `${target}.clip`
      if (this.unity && e.callee.name === '设视频片段') return `${target}.clip = ${args[0]}`
      if (this.unity && e.callee.name === '取视频速度') return `${target}.playbackSpeed`
      if (this.unity && e.callee.name === '设视频速度') return `${target}.playbackSpeed = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取视频循环') return `${target}.isLooping`
      if (this.unity && e.callee.name === '设视频循环') return `${target}.isLooping = ${args[0]}`
      if (this.unity && e.callee.name === '取视频播放中') return `${target}.isPlaying`
      if (this.unity && e.callee.name === '取视频时间') return `${target}.time`
      if (this.unity && e.callee.name === '设视频时间') return `${target}.time = ${args[0]}`
      if (this.unity && e.callee.name === '取视频帧') return `${target}.frame`
      if (this.unity && e.callee.name === '设视频帧') return `${target}.frame = ${args[0]}`
      if (this.unity && e.callee.name === '取视频帧数') return `${target}.frameCount`
      if (this.unity && e.callee.name === '取视频唤醒播放') return `${target}.playOnAwake`
      if (this.unity && e.callee.name === '设视频唤醒播放') return `${target}.playOnAwake = ${args[0]}`
      if (this.unity && e.callee.name === '取视频首帧等待') return `${target}.waitForFirstFrame`
      if (this.unity && e.callee.name === '设视频首帧等待') return `${target}.waitForFirstFrame = ${args[0]}`
      if (this.unity && e.callee.name === '取视频音频轨道数') return `${target}.audioTrackCount`
      if (this.unity && e.callee.name === '取视频音频音量') return `${target}.GetDirectAudioVolume(${args[0]})`
      if (this.unity && e.callee.name === '设视频音频音量') return `${target}.SetDirectAudioVolume(${args[0]}, (float)(${args[1]}))`
      if (this.unity && e.callee.name === '取阴影组件') return `${target}.GetComponent<UnityEngine.UI.Shadow>()`
      if (this.unity && e.callee.name === '取轮廓组件') return `${target}.GetComponent<UnityEngine.UI.Outline>()`
      if (this.unity && e.callee.name === '取滑动条') return `${target}.GetComponent<UnityEngine.UI.Slider>()`
      if (this.unity && e.callee.name === '取输入框') return `${target}.GetComponent<UnityEngine.UI.InputField>()`
      if (this.unity && e.callee.name === '取开关') return `${target}.GetComponent<UnityEngine.UI.Toggle>()`
      if (this.unity && e.callee.name === '取下拉框') return `${target}.GetComponent<UnityEngine.UI.Dropdown>()`
      if (this.unity && e.callee.name === '取滚动条') return `${target}.GetComponent<UnityEngine.UI.Scrollbar>()`
      if (this.unity && e.callee.name === '取开关组') return `${target}.GetComponent<UnityEngine.UI.ToggleGroup>()`
      if (this.unity && e.callee.name === '取滚动视图') return `${target}.GetComponent<UnityEngine.UI.ScrollRect>()`
      if (this.unity && e.callee.name === '取当前值') return `${target}.value`
      if (this.unity && e.callee.name === '设当前值') return `${target}.value = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取最小值') return `${target}.minValue`
      if (this.unity && e.callee.name === '设最小值') return `${target}.minValue = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取最大值') return `${target}.maxValue`
      if (this.unity && e.callee.name === '设最大值') return `${target}.maxValue = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取颜色') return `${target}.color`
      if (this.unity && e.callee.name === '设颜色') return `${target}.color = ${args[0]}`
      if (this.unity && e.callee.name === '取精灵' && args.length === 0) return `${target}.sprite`
      if (this.unity && e.callee.name === '取精灵' && args.length === 1) return `${target}.GetSprite(${args[0]})`
      if (this.unity && e.callee.name === '取精灵数量') return `${target}.spriteCount`
      if (this.unity && e.callee.name === '取绑定为默认') return `${target}.bindAsDefault`
      if (this.unity && e.callee.name === '设绑定为默认') return `${target}.bindAsDefault = ${args[0]}`
      if (this.unity && e.callee.name === '设精灵') return `${target}.sprite = ${args[0]}`
      if (this.unity && e.callee.name === '取绘制模式') return `${target}.drawMode`
      if (this.unity && e.callee.name === '取精灵边界') return `${target}.bounds`
      if (this.unity && e.callee.name === '取像素每单位') return `${target}.pixelsPerUnit`
      if (this.unity && e.callee.name === '取精灵轴心') return `${target}.pivot`
      if (this.unity && e.callee.name === '取精灵纹理') return `${target}.texture`
      if (this.unity && e.callee.name === '设绘制模式') return `${target}.drawMode = ${args[0]}`
      if (this.unity && e.callee.name === '取精灵尺寸') return `${target}.size`
      if (this.unity && e.callee.name === '设精灵尺寸') return `${target}.size = ${args[0]}`
      if (this.unity && e.callee.name === '取翻转X') return `${target}.flipX`
      if (this.unity && e.callee.name === '设翻转X') return `${target}.flipX = ${args[0]}`
      if (this.unity && e.callee.name === '取翻转Y') return `${target}.flipY`
      if (this.unity && e.callee.name === '设翻转Y') return `${target}.flipY = ${args[0]}`
      if (this.unity && e.callee.name === '取字号') return `${target}.fontSize`
      if (this.unity && e.callee.name === '设字号') return `${target}.fontSize = ${args[0]}`
      if (this.unity && e.callee.name === '取富文本') return `${target}.supportRichText`
      if (this.unity && e.callee.name === '设富文本') return `${target}.supportRichText = ${args[0]}`
      if (this.unity && e.callee.name === '取对齐') return `${target}.alignment`
      if (this.unity && e.callee.name === '设对齐') return `${target}.alignment = ${args[0]}`
      if (this.unity && e.callee.name === '取按几何对齐') return `${target}.alignByGeometry`
      if (this.unity && e.callee.name === '设按几何对齐') return `${target}.alignByGeometry = ${args[0]}`
      if (this.unity && e.callee.name === '取字体样式') return `${target}.fontStyle`
      if (this.unity && e.callee.name === '设字体样式') return `${target}.fontStyle = ${args[0]}`
      if (this.unity && e.callee.name === '取行距') return `${target}.lineSpacing`
      if (this.unity && e.callee.name === '设行距') return `${target}.lineSpacing = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取水平溢出') return `${target}.horizontalOverflow`
      if (this.unity && e.callee.name === '设水平溢出') return `${target}.horizontalOverflow = ${args[0]}`
      if (this.unity && e.callee.name === '取垂直溢出') return `${target}.verticalOverflow`
      if (this.unity && e.callee.name === '设垂直溢出') return `${target}.verticalOverflow = ${args[0]}`
      if (this.unity && e.callee.name === '取最佳适配') return `${target}.resizeTextForBestFit`
      if (this.unity && e.callee.name === '设最佳适配') return `${target}.resizeTextForBestFit = ${args[0]}`
      if (this.unity && e.callee.name === '取最小字号') return `${target}.resizeTextMinSize`
      if (this.unity && e.callee.name === '设最小字号') return `${target}.resizeTextMinSize = ${args[0]}`
      if (this.unity && e.callee.name === '取最大字号') return `${target}.resizeTextMaxSize`
      if (this.unity && e.callee.name === '设最大字号') return `${target}.resizeTextMaxSize = ${args[0]}`
      if (this.unity && e.callee.name === '取字体') return `${target}.font`
      if (this.unity && e.callee.name === '设字体') return `${target}.font = ${args[0]}`
      if (this.unity && e.callee.name === '取字符大小') return `${target}.characterSize`
      if (this.unity && e.callee.name === '设字符大小') return `${target}.characterSize = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取偏移Z') return `${target}.offsetZ`
      if (this.unity && e.callee.name === '设偏移Z') return `${target}.offsetZ = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取文本网格对齐') return `${target}.alignment`
      if (this.unity && e.callee.name === '设文本网格对齐') return `${target}.alignment = ${args[0]}`
      if (this.unity && e.callee.name === '取网格富文本') return `${target}.richText`
      if (this.unity && e.callee.name === '设网格富文本') return `${target}.richText = ${args[0]}`
      if (this.unity && e.callee.name === '取射线目标') return `${target}.raycastTarget`
      if (this.unity && e.callee.name === '设射线目标') return `${target}.raycastTarget = ${args[0]}`
      if (this.unity && e.callee.name === '取可遮罩') return `${target}.maskable`
      if (this.unity && e.callee.name === '设可遮罩') return `${target}.maskable = ${args[0]}`
      if (this.unity && e.callee.name === '取填充量') return `${target}.fillAmount`
      if (this.unity && e.callee.name === '取图像精灵') return `${target}.sprite`
      if (this.unity && e.callee.name === '设图像精灵') return `${target}.sprite = ${args[0]}`
      if (this.unity && e.callee.name === '取覆盖精灵') return `${target}.overrideSprite`
      if (this.unity && e.callee.name === '设覆盖精灵') return `${target}.overrideSprite = ${args[0]}`
      if (this.unity && e.callee.name === '取透明度命中阈值') return `${target}.alphaHitTestMinimumThreshold`
      if (this.unity && e.callee.name === '设透明度命中阈值') return `${target}.alphaHitTestMinimumThreshold = (float)(${args[0]})`
      if (this.unity && e.callee.name === '设填充量') return `${target}.fillAmount = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取保持比例') return `${target}.preserveAspect`
      if (this.unity && e.callee.name === '设保持比例') return `${target}.preserveAspect = ${args[0]}`
      if (this.unity && e.callee.name === '取图像类型') return `${target}.type`
      if (this.unity && e.callee.name === '设图像类型') return `${target}.type = ${args[0]}`
      if (this.unity && e.callee.name === '取填充方法') return `${target}.fillMethod`
      if (this.unity && e.callee.name === '设填充方法') return `${target}.fillMethod = ${args[0]}`
      if (this.unity && e.callee.name === '取填充原点') return `${target}.fillOrigin`
      if (this.unity && e.callee.name === '设填充原点') return `${target}.fillOrigin = ${args[0]}`
      if (this.unity && e.callee.name === '取填充顺时针') return `${target}.fillClockwise`
      if (this.unity && e.callee.name === '设填充顺时针') return `${target}.fillClockwise = ${args[0]}`
      if (this.unity && e.callee.name === '取填充中心') return `${target}.fillCenter`
      if (this.unity && e.callee.name === '设填充中心') return `${target}.fillCenter = ${args[0]}`
      if (this.unity && e.callee.name === '取像素每单位倍数') return `${target}.pixelsPerUnitMultiplier`
      if (this.unity && e.callee.name === '设像素每单位倍数') return `${target}.pixelsPerUnitMultiplier = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取使用精灵网格') return `${target}.useSpriteMesh`
      if (this.unity && e.callee.name === '设使用精灵网格') return `${target}.useSpriteMesh = ${args[0]}`
      if (this.unity && e.callee.name === '取整数') return `${target}.wholeNumbers`
      if (this.unity && e.callee.name === '设整数') return `${target}.wholeNumbers = ${args[0]}`
      if (this.unity && e.callee.name === '取方向') return `${target}.direction`
      if (this.unity && e.callee.name === '设方向') return `${target}.direction = ${args[0]}`
      if (this.unity && e.callee.name === '取显示遮罩图形') return `${target}.showMaskGraphic`
      if (this.unity && e.callee.name === '设显示遮罩图形') return `${target}.showMaskGraphic = ${args[0]}`
      if (this.unity && e.callee.name === '取遮罩内边距') return `${target}.padding`
      if (this.unity && e.callee.name === '设遮罩内边距') return `${target}.padding = ${args[0]}`
      if (this.unity && e.callee.name === '取文本') return `${target}.text`
      if (this.unity && e.callee.name === '设文本') return `${target}.text = ${args[0]}`
      if (this.unity && e.callee.name === '取选中') return `${target}.isOn`
      if (this.unity && e.callee.name === '设选中') return `${target}.isOn = ${args[0]}`
      if (this.unity && e.callee.name === '取组') return `${target}.group`
      if (this.unity && e.callee.name === '设组') return `${target}.group = ${args[0]}`
      if (this.unity && e.callee.name === '取开关图形') return `(UnityEngine.UI.Image)${target}.graphic`
      if (this.unity && e.callee.name === '设开关图形') return `${target}.graphic = ${args[0]}`
      if (this.unity && e.callee.name === '取开关过渡') return `${target}.toggleTransition`
      if (this.unity && e.callee.name === '设开关过渡') return `${target}.toggleTransition = ${args[0]}`
      if (this.unity && e.callee.name === '取允许关闭所有') return `${target}.allowSwitchOff`
      if (this.unity && e.callee.name === '设允许关闭所有') return `${target}.allowSwitchOff = ${args[0]}`
      if (this.unity && e.callee.name === '取活动数量') return `new List<UnityEngine.UI.Toggle>(${target}.ActiveToggles()).Count`
      if (this.unity && e.callee.name === '取活动开关') return `new List<UnityEngine.UI.Toggle>(${target}.ActiveToggles())`
      if (this.unity && e.callee.name === '取标准化值') return `${target}.normalizedValue`
      if (this.unity && e.callee.name === '设标准化值') return `${target}.normalizedValue = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取标题文本') return `${target}.captionText`
      if (this.unity && e.callee.name === '设标题文本') return `${target}.captionText = ${args[0]}`
      if (this.unity && e.callee.name === '取选项文本组件') return `${target}.itemText`
      if (this.unity && e.callee.name === '设选项文本组件') return `${target}.itemText = ${args[0]}`
      if (this.unity && e.callee.name === '取选项图像组件') return `${target}.itemImage`
      if (this.unity && e.callee.name === '设选项图像组件') return `${target}.itemImage = ${args[0]}`
      if (this.unity && e.callee.name === '取选项图像') return `${target}.options[${args[0]}].image`
      if (this.unity && e.callee.name === '添加选项图标') return `${target}.options.Add(new UnityEngine.UI.Dropdown.OptionData(${args[0]}, ${args[1]}))`
      if (this.unity && e.callee.name === '取选中项') return `${target}.value`
      if (this.unity && e.callee.name === '设选中项') return `${target}.value = ${args[0]}`
      if (this.unity && e.callee.name === '取选项数量') return `${target}.options.Count`
      if (this.unity && e.callee.name === '取当前选项文本') return `${target}.options[${target}.value].text`
      if (this.unity && e.callee.name === '取选项文本') return `${target}.options[${args[0]}].text`
      if (this.unity && e.callee.name === '设选项文本') return `${target}.options[${args[0]}].text = ${args[1]}`
      if (this.unity && e.callee.name === '添加选项') return `${target}.options.Add(new UnityEngine.UI.Dropdown.OptionData(${args[0]}))`
      if (this.unity && e.callee.name === '清空选项') return `${target}.options.Clear()`
      if (this.unity && e.callee.name === '刷新选项') return `${target}.RefreshShownValue()`
      if (this.unity && e.callee.name === '取把手大小') return `${target}.size`
      if (this.unity && e.callee.name === '设把手大小') return `${target}.size = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取步数') return `${target}.numberOfSteps`
      if (this.unity && e.callee.name === '设步数') return `${target}.numberOfSteps = ${args[0]}`
      if (this.unity && e.callee.name === '取水平') return `${target}.horizontal`
      if (this.unity && e.callee.name === '设水平') return `${target}.horizontal = ${args[0]}`
      if (this.unity && e.callee.name === '取垂直') return `${target}.vertical`
      if (this.unity && e.callee.name === '设垂直') return `${target}.vertical = ${args[0]}`
      if (this.unity && e.callee.name === '取水平位置') return `${target}.horizontalNormalizedPosition`
      if (this.unity && e.callee.name === '设水平位置') return `${target}.horizontalNormalizedPosition = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取垂直位置') return `${target}.verticalNormalizedPosition`
      if (this.unity && e.callee.name === '设垂直位置') return `${target}.verticalNormalizedPosition = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取内容') return `${target}.content`
      if (this.unity && e.callee.name === '设内容') return `${target}.content = ${args[0]}`
      if (this.unity && e.callee.name === '取视口') return `${target}.viewport`
      if (this.unity && e.callee.name === '取视图矩形') return `${target}.viewRect`
      if (this.unity && e.callee.name === '取自动隐藏滚动条') return `${target}.autoHideAndExpandViewport`
      if (this.unity && e.callee.name === '设视口') return `${target}.viewport = ${args[0]}`
      if (this.unity && e.callee.name === '设自动隐藏滚动条') return `${target}.autoHideAndExpandViewport = ${args[0]}`
      if (this.unity && e.callee.name === '取水平滚动条') return `${target}.horizontalScrollbar`
      if (this.unity && e.callee.name === '设水平滚动条') return `${target}.horizontalScrollbar = ${args[0]}`
      if (this.unity && e.callee.name === '取垂直滚动条') return `${target}.verticalScrollbar`
      if (this.unity && e.callee.name === '设垂直滚动条') return `${target}.verticalScrollbar = ${args[0]}`
      if (this.unity && e.callee.name === '取惯性') return `${target}.inertia`
      if (this.unity && e.callee.name === '设惯性') return `${target}.inertia = ${args[0]}`
      if (this.unity && e.callee.name === '取减速') return `${target}.decelerationRate`
      if (this.unity && e.callee.name === '设减速') return `${target}.decelerationRate = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取弹性') return `${target}.elasticity`
      if (this.unity && e.callee.name === '设弹性') return `${target}.elasticity = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取滚动敏感度') return `${target}.scrollSensitivity`
      if (this.unity && e.callee.name === '设滚动敏感度') return `${target}.scrollSensitivity = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取移动类型') return `${target}.movementType`
      if (this.unity && e.callee.name === '设移动类型') return `${target}.movementType = ${args[0]}`
      if (this.unity && e.callee.name === '取标准化位置') return `${target}.normalizedPosition`
      if (this.unity && e.callee.name === '设标准化位置') return `${target}.normalizedPosition = ${args[0]}`
      if (this.unity && e.callee.name === '取滚动速度') return `${target}.velocity`
      if (this.unity && e.callee.name === '停止滚动') return `${target}.StopMovement()`
      if (this.unity && e.callee.name === '取模式') return `${target}.aspectMode`
      if (this.unity && e.callee.name === '设模式') return `${target}.aspectMode = ${args[0]}`
      if (this.unity && e.callee.name === '设宽高比') return `${target}.aspectRatio = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取可交互') return `${target}.interactable`
      if (this.unity && e.callee.name === '设可交互') return `${target}.interactable = ${args[0]}`
      if (this.unity && e.callee.name === '取正常颜色') return `Unity运行时.取选择颜色(${target}, 0)`
      if (this.unity && e.callee.name === '设正常颜色') return `Unity运行时.设选择颜色(${target}, 0, ${args[0]})`
      if (this.unity && e.callee.name === '取高亮颜色') return `Unity运行时.取选择颜色(${target}, 1)`
      if (this.unity && e.callee.name === '设高亮颜色') return `Unity运行时.设选择颜色(${target}, 1, ${args[0]})`
      if (this.unity && e.callee.name === '取按下颜色') return `Unity运行时.取选择颜色(${target}, 2)`
      if (this.unity && e.callee.name === '设按下颜色') return `Unity运行时.设选择颜色(${target}, 2, ${args[0]})`
      if (this.unity && e.callee.name === '取选中颜色') return `Unity运行时.取选择颜色(${target}, 3)`
      if (this.unity && e.callee.name === '设选中颜色') return `Unity运行时.设选择颜色(${target}, 3, ${args[0]})`
      if (this.unity && e.callee.name === '取禁用颜色') return `Unity运行时.取选择颜色(${target}, 4)`
      if (this.unity && e.callee.name === '设禁用颜色') return `Unity运行时.设选择颜色(${target}, 4, ${args[0]})`
      if (this.unity && e.callee.name === '取颜色倍数') return `Unity运行时.取颜色倍数(${target})`
      if (this.unity && e.callee.name === '设颜色倍数') return `Unity运行时.设颜色倍数(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取按钮图像') return `${target}.image`
      if (this.unity && e.callee.name === '设按钮图像') return `${target}.image = ${args[0]}`
      if (this.unity && e.callee.name === '取按钮高亮精灵') return `Unity运行时.取按钮精灵状态(${target}, 0)`
      if (this.unity && e.callee.name === '设按钮高亮精灵') return `Unity运行时.设按钮精灵状态(${target}, 0, ${args[0]})`
      if (this.unity && e.callee.name === '取按钮按下精灵') return `Unity运行时.取按钮精灵状态(${target}, 1)`
      if (this.unity && e.callee.name === '设按钮按下精灵') return `Unity运行时.设按钮精灵状态(${target}, 1, ${args[0]})`
      if (this.unity && e.callee.name === '取按钮选中精灵') return `Unity运行时.取按钮精灵状态(${target}, 2)`
      if (this.unity && e.callee.name === '设按钮选中精灵') return `Unity运行时.设按钮精灵状态(${target}, 2, ${args[0]})`
      if (this.unity && e.callee.name === '取按钮禁用精灵') return `Unity运行时.取按钮精灵状态(${target}, 3)`
      if (this.unity && e.callee.name === '设按钮禁用精灵') return `Unity运行时.设按钮精灵状态(${target}, 3, ${args[0]})`
      if (this.unity && e.callee.name === '取按钮正常触发器') return `Unity运行时.取按钮动画触发器(${target}, 0)`
      if (this.unity && e.callee.name === '设按钮正常触发器') return `Unity运行时.设按钮动画触发器(${target}, 0, ${args[0]})`
      if (this.unity && e.callee.name === '取按钮高亮触发器') return `Unity运行时.取按钮动画触发器(${target}, 1)`
      if (this.unity && e.callee.name === '设按钮高亮触发器') return `Unity运行时.设按钮动画触发器(${target}, 1, ${args[0]})`
      if (this.unity && e.callee.name === '取按钮按下触发器') return `Unity运行时.取按钮动画触发器(${target}, 2)`
      if (this.unity && e.callee.name === '设按钮按下触发器') return `Unity运行时.设按钮动画触发器(${target}, 2, ${args[0]})`
      if (this.unity && e.callee.name === '取按钮选中触发器') return `Unity运行时.取按钮动画触发器(${target}, 3)`
      if (this.unity && e.callee.name === '设按钮选中触发器') return `Unity运行时.设按钮动画触发器(${target}, 3, ${args[0]})`
      if (this.unity && e.callee.name === '取按钮禁用触发器') return `Unity运行时.取按钮动画触发器(${target}, 4)`
      if (this.unity && e.callee.name === '设按钮禁用触发器') return `Unity运行时.设按钮动画触发器(${target}, 4, ${args[0]})`
      if (this.unity && e.callee.name === '取过渡') return `${target}.transition`
      if (this.unity && e.callee.name === '设过渡') return `${target}.transition = ${args[0]}`
      if (this.unity && e.callee.name === '取导航模式') return `Unity运行时.取导航模式(${target})`
      if (this.unity && e.callee.name === '设导航模式') return `Unity运行时.设导航模式(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取填充矩形') return `${target}.fillRect`
      if (this.unity && e.callee.name === '设填充矩形') return `${target}.fillRect = ${args[0]}`
      if (this.unity && e.callee.name === '取把手矩形') return `${target}.handleRect`
      if (this.unity && e.callee.name === '设把手矩形') return `${target}.handleRect = ${args[0]}`
      if (this.unity && e.callee.name === '取输入文本组件') return `${target}.textComponent`
      if (this.unity && e.callee.name === '设输入文本组件') return `${target}.textComponent = ${args[0]}`
      if (this.unity && e.callee.name === '取模板') return `${target}.template`
      if (this.unity && e.callee.name === '设模板') return `${target}.template = ${args[0]}`
      if (this.unity && e.callee.name === '取标题图像') return `${target}.captionImage`
      if (this.unity && e.callee.name === '设标题图像') return `${target}.captionImage = ${args[0]}`
      if (this.unity && e.callee.name === '取淡入速度') return `${target}.alphaFadeSpeed`
      if (this.unity && e.callee.name === '设淡入速度') return `${target}.alphaFadeSpeed = (float)(${args[0]})`
      if (this.unity && e.callee.name === '显示') return `${target}.Show()`
      if (this.unity && e.callee.name === '隐藏') return `${target}.Hide()`
      if (this.unity && e.callee.name === '取滚动条间距') return `${target}.scrollbarSpacing`
      if (this.unity && e.callee.name === '设滚动条间距') return `${target}.scrollbarSpacing = (float)(${args[0]})`
      if (this.unity && e.callee.name === '绑定点击') return `${target}.onClick.AddListener(${args[0]})`
      if (this.unity && e.callee.name === '绑定变化') return `${target}.onValueChanged.AddListener(${args[0]})`
      if (this.unity && e.callee.name === '绑定结束编辑') return `${target}.onEndEdit.AddListener(${args[0]})`
      if (this.unity && e.callee.name === '绑定提交') return `${target}.onSubmit.AddListener(${args[0]})`
      if (this.unity && e.callee.name === '清除点击') return `${target}.onClick.RemoveAllListeners()`
      if (this.unity && e.callee.name === '清除变化') return `${target}.onValueChanged.RemoveAllListeners()`
      if (this.unity && e.callee.name === '清除提交') return `${target}.onSubmit.RemoveAllListeners()`
      if (this.unity && e.callee.name === '清除结束编辑') return `${target}.onEndEdit.RemoveAllListeners()`
      if (this.unity && e.callee.name === '取内容类型') return `${target}.contentType`
      if (this.unity && e.callee.name === '设内容类型') return `${target}.contentType = ${args[0]}`
      if (this.unity && e.callee.name === '取行类型') return `${target}.lineType`
      if (this.unity && e.callee.name === '设行类型') return `${target}.lineType = ${args[0]}`
      if (this.unity && e.callee.name === '取只读') return `${target}.readOnly`
      if (this.unity && e.callee.name === '设只读') return `${target}.readOnly = ${args[0]}`
      if (this.unity && e.callee.name === '取字符限制') return `${target}.characterLimit`
      if (this.unity && e.callee.name === '设字符限制') return `${target}.characterLimit = ${args[0]}`
      if (this.unity && e.callee.name === '取光标位置') return `${target}.caretPosition`
      if (this.unity && e.callee.name === '设光标位置') return `${target}.caretPosition = ${args[0]}`
      if (this.unity && e.callee.name === '取选择起点') return `${target}.selectionAnchorPosition`
      if (this.unity && e.callee.name === '设选择起点') return `${target}.selectionAnchorPosition = ${args[0]}`
      if (this.unity && e.callee.name === '取选择终点') return `${target}.selectionFocusPosition`
      if (this.unity && e.callee.name === '设选择终点') return `${target}.selectionFocusPosition = ${args[0]}`
      if (this.unity && e.callee.name === '激活输入框') return `${target}.ActivateInputField()`
      if (this.unity && e.callee.name === '取消输入框') return `${target}.DeactivateInputField()`
      if (this.unity && e.callee.name === '取光标闪烁速度') return `${target}.caretBlinkRate`
      if (this.unity && e.callee.name === '设光标闪烁速度') return `${target}.caretBlinkRate = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取光标宽度') return `${target}.caretWidth`
      if (this.unity && e.callee.name === '设光标宽度') return `${target}.caretWidth = (int)(${args[0]})`
      if (this.unity && e.callee.name === '取光标颜色') return `${target}.caretColor`
      if (this.unity && e.callee.name === '设光标颜色') return `${target}.caretColor = ${args[0]}`
      if (this.unity && e.callee.name === '取自定义光标颜色') return `${target}.customCaretColor`
      if (this.unity && e.callee.name === '设自定义光标颜色') return `${target}.customCaretColor = ${args[0]}`
      if (this.unity && e.callee.name === '取选择颜色') return `${target}.selectionColor`
      if (this.unity && e.callee.name === '设选择颜色') return `${target}.selectionColor = ${args[0]}`
      if (this.unity && e.callee.name === '取速度') return `Unity运行时.取速度(${target})`
      if (this.unity && e.callee.name === '设速度') return `Unity运行时.设速度(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '添加力') return `${target}.AddForce(${args[0]})`
      if (this.unity && e.callee.name === '添加力模式') return `${target}.AddForce(${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '添加位置力') return `${target}.AddForceAtPosition(${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '添加位置力模式') return `${target}.AddForceAtPosition(${args[0]}, ${args[1]}, ${args[2]})`
      if (this.unity && e.callee.name === '添加相对力') return `${target}.AddRelativeForce(${args[0]})`
      if (this.unity && e.callee.name === '取恒力') return `${target}.force`
      if (this.unity && e.callee.name === '设恒力') return `${target}.force = ${args[0]}`
      if (this.unity && e.callee.name === '取恒扭矩') return `${target}.torque`
      if (this.unity && e.callee.name === '设恒扭矩') return `${target}.torque = ${args[0]}`
      if (this.unity && e.callee.name === '取相对恒力') return `${target}.relativeForce`
      if (this.unity && e.callee.name === '设相对恒力') return `${target}.relativeForce = ${args[0]}`
      if (this.unity && e.callee.name === '取相对恒扭矩') return `${target}.relativeTorque`
      if (this.unity && e.callee.name === '设相对恒扭矩') return `${target}.relativeTorque = ${args[0]}`
      if (this.unity && e.callee.name === '添加相对力模式') return `${target}.AddRelativeForce(${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '添加相对扭矩模式') return `${target}.AddRelativeTorque(${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '取质量') return `${target}.mass`
      if (this.unity && e.callee.name === '设质量') return `${target}.mass = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取重力') return `${target}.useGravity`
      if (this.unity && e.callee.name === '设重力') return `${target}.useGravity = ${args[0]}`
      if (this.unity && e.callee.name === '取运动学') return `${target}.isKinematic`
      if (this.unity && e.callee.name === '设运动学') return `${target}.isKinematic = ${args[0]}`
      if (this.unity && e.callee.name === '取阻力') return `Unity运行时.取阻力(${target})`
      if (this.unity && e.callee.name === '设阻力') return `Unity运行时.设阻力(${target}, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取角阻力') return `Unity运行时.取角阻力(${target})`
      if (this.unity && e.callee.name === '设角阻力') return `Unity运行时.设角阻力(${target}, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取角速度') return `Unity运行时.取角速度(${target})`
      if (this.unity && e.callee.name === '设角速度') return `Unity运行时.设角速度(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取最大角速度') return `${target}.maxAngularVelocity`
      if (this.unity && e.callee.name === '设最大角速度') return `${target}.maxAngularVelocity = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取最大线性速度') return `${target}.maxLinearVelocity`
      if (this.unity && e.callee.name === '设最大线性速度') return `${target}.maxLinearVelocity = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取刚体旋转') return `${target}.rotation`
      if (this.unity && e.callee.name === '设刚体旋转') return `${target}.rotation = ${args[0]}`
      if (this.unity && e.callee.name === '取求解器迭代') return `${target}.solverIterations`
      if (this.unity && e.callee.name === '设求解器迭代') return `${target}.solverIterations = ${args[0]}`
      if (this.unity && e.callee.name === '取求解器速度迭代') return `${target}.solverVelocityIterations`
      if (this.unity && e.callee.name === '设求解器速度迭代') return `${target}.solverVelocityIterations = ${args[0]}`
      if (this.unity && e.callee.name === '取自动质心') return `${target}.automaticCenterOfMass`
      if (this.unity && e.callee.name === '设自动质心') return `${target}.automaticCenterOfMass = ${args[0]}`
      if (this.unity && e.callee.name === '取自动惯性张量') return `${target}.automaticInertiaTensor`
      if (this.unity && e.callee.name === '设自动惯性张量') return `${target}.automaticInertiaTensor = ${args[0]}`
      if (this.unity && e.callee.name === '取旋转冻结') return `${target}.freezeRotation`
      if (this.unity && e.callee.name === '设旋转冻结') return `${target}.freezeRotation = ${args[0]}`
      if (this.unity && e.callee.name === '取位置2D') return `${target}.position`
      if (this.unity && e.callee.name === '设位置2D') return `${target}.position = ${args[0]}`
      if (this.unity && e.callee.name === '取旋转2D') return `${target}.rotation`
      if (this.unity && e.callee.name === '设旋转2D') return `${target}.rotation = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取自动质量2D') return `${target}.useAutoMass`
      if (this.unity && e.callee.name === '设自动质量2D') return `${target}.useAutoMass = ${args[0]}`
      if (this.unity && e.callee.name === '取质心2D') return `${target}.centerOfMass`
      if (this.unity && e.callee.name === '设质心2D') return `${target}.centerOfMass = ${args[0]}`
      if (this.unity && e.callee.name === '取惯性2D') return `${target}.inertia`
      if (this.unity && e.callee.name === '设惯性2D') return `${target}.inertia = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取休眠模式2D') return `${target}.sleepMode`
      if (this.unity && e.callee.name === '设休眠模式2D') return `${target}.sleepMode = ${args[0]}`
      if (this.unity && e.callee.name === '取模拟') return `${target}.simulated`
      if (this.unity && e.callee.name === '设模拟') return `${target}.simulated = ${args[0]}`
      if (this.unity && e.callee.name === '移动位置') return `${target}.MovePosition(${args[0]})`
      if (this.unity && e.callee.name === '移动旋转') return `${target}.MoveRotation(${args[0]})`
      if (this.unity && e.callee.name === '添加扭矩2D') return `${target}.AddTorque((float)(${args[0]}))`
      if (this.unity && e.callee.name === '添加位置力2D') return `${target}.AddForceAtPosition(${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '休眠2D') return `${target}.Sleep()`
      if (this.unity && e.callee.name === '唤醒2D') return `${target}.WakeUp()`
      if (this.unity && e.callee.name === '取休眠2D') return `${target}.IsSleeping()`
      if (this.unity && e.callee.name === '取插值2D') return `${target}.interpolation`
      if (this.unity && e.callee.name === '设插值2D') return `${target}.interpolation = ${args[0]}`
      if (this.unity && e.callee.name === '取碰撞检测2D') return `${target}.collisionDetectionMode`
      if (this.unity && e.callee.name === '设碰撞检测2D') return `${target}.collisionDetectionMode = ${args[0]}`
      if (this.unity && e.callee.name === '取插值') return `${target}.interpolation`
      if (this.unity && e.callee.name === '设插值') return `${target}.interpolation = ${args[0]}`
      if (this.unity && e.callee.name === '取碰撞检测') return `${target}.collisionDetectionMode`
      if (this.unity && e.callee.name === '设碰撞检测') return `${target}.collisionDetectionMode = ${args[0]}`
      if (this.unity && e.callee.name === '取约束') return `${target}.constraints`
      if (this.unity && e.callee.name === '设约束') return `${target}.constraints = ${args[0]}`
      if (this.unity && e.callee.name === '取约束2D') return `${target}.constraints`
      if (this.unity && e.callee.name === '设约束2D') return `${target}.constraints = ${args[0]}`
      if (this.unity && e.callee.name === '休眠') return `${target}.Sleep()`
      if (this.unity && e.callee.name === '唤醒') return `${target}.WakeUp()`
      if (this.unity && e.callee.name === '取休眠') return `${target}.IsSleeping()`
      if (this.unity && e.callee.name === '添加扭矩') return `${target}.AddTorque(${args[0]})`
      if (this.unity && e.callee.name === '添加扭矩模式') return `${target}.AddTorque(${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '添加相对扭矩') return `${target}.AddRelativeTorque(${args[0]})`
      if (this.unity && e.callee.name === '添加爆炸力') {
        return `${target}.AddExplosionForce((float)(${args[0]}), ${args[1]}, (float)(${args[2]}), (float)(${args[3]}))`
      }
      if (this.unity && e.callee.name === '取点速度') return `${target}.GetPointVelocity(${args[0]})`
      if (this.unity && e.callee.name === '取相对点速度') return `${target}.GetRelativePointVelocity(${args[0]})`
      if (this.unity && e.callee.name === '取最近点') return `${target}.ClosestPointOnBounds(${args[0]})`
      if (this.unity && e.callee.name === '取质心') return `${target}.centerOfMass`
      if (this.unity && e.callee.name === '设质心') return `${target}.centerOfMass = ${args[0]}`
      if (this.unity && e.callee.name === '取世界质心') return `${target}.worldCenterOfMass`
      if (this.unity && e.callee.name === '取惯性张量') return `${target}.inertiaTensor`
      if (this.unity && e.callee.name === '设惯性张量') return `${target}.inertiaTensor = ${args[0]}`
      if (this.unity && e.callee.name === '取惯性张量旋转') return `${target}.inertiaTensorRotation`
      if (this.unity && e.callee.name === '设惯性张量旋转') return `${target}.inertiaTensorRotation = ${args[0]}`
      if (this.unity && e.callee.name === '取最大去穿透速度') return `${target}.maxDepenetrationVelocity`
      if (this.unity && e.callee.name === '设最大去穿透速度') return `${target}.maxDepenetrationVelocity = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取休眠阈值') return `${target}.sleepThreshold`
      if (this.unity && e.callee.name === '设休眠阈值') return `${target}.sleepThreshold = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取不可移动') return `${target}.immovable`
      if (this.unity && e.callee.name === '设不可移动') return `${target}.immovable = ${args[0]}`
      if (this.unity && e.callee.name === '取线性阻尼') return `${target}.linearDamping`
      if (this.unity && e.callee.name === '设线性阻尼') return `${target}.linearDamping = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取角阻尼') return `${target}.angularDamping`
      if (this.unity && e.callee.name === '设角阻尼') return `${target}.angularDamping = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取线速度') return `${target}.linearVelocity`
      if (this.unity && e.callee.name === '设线速度') return `${target}.linearVelocity = ${args[0]}`
      if (this.unity && e.callee.name === '取关节类型') return `${target}.jointType`
      if (this.unity && e.callee.name === '取锚点位置') return `${target}.anchorPosition`
      if (this.unity && e.callee.name === '设锚点位置') return `${target}.anchorPosition = ${args[0]}`
      if (this.unity && e.callee.name === '取锚点旋转') return `${target}.anchorRotation`
      if (this.unity && e.callee.name === '设锚点旋转') return `${target}.anchorRotation = ${args[0]}`
      if (this.unity && e.callee.name === '取父锚点位置') return `${target}.parentAnchorPosition`
      if (this.unity && e.callee.name === '取父锚点旋转') return `${target}.parentAnchorRotation`
      if (this.unity && e.callee.name === '取连接关节体') return `${target}.connectedArticulationBody`
      if (this.unity && e.callee.name === '取关节体休眠') return `${target}.isSleeping`
      if (this.unity && e.callee.name === '取细节层次启用') return `${target}.enabled`
      if (this.unity && e.callee.name === '设细节层次启用') return `${target}.enabled = ${args[0]}`
      if (this.unity && e.callee.name === '取细节层次大小') return `${target}.size`
      if (this.unity && e.callee.name === '设细节层次大小') return `${target}.size = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取细节层次淡化模式') return `${target}.fadeMode`
      if (this.unity && e.callee.name === '设细节层次淡化模式') return `${target}.fadeMode = ${args[0]}`
      if (this.unity && e.callee.name === '取细节层次数量') return `${target}.lodCount`
      if (this.unity && e.callee.name === '取细节层次参考点') return `${target}.localReferencePoint`
      if (this.unity && e.callee.name === '设细节层次参考点') return `${target}.localReferencePoint = ${args[0]}`
      if (this.unity && e.callee.name === '强制细节层次') return `${target}.ForceLOD(${args[0]})`
      if (this.unity && e.callee.name === '重新计算细节层次包围盒') return `${target}.RecalculateBounds()`
      if (this.unity && e.callee.name === '取细节层次过渡高度') return `Unity运行时.取细节层次过渡高度(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '设细节层次过渡高度') return `Unity运行时.设细节层次过渡高度(${target}, ${args[0]}, (float)(${args[1]}))`
      if (this.unity && e.callee.name === '取细节层次淡入宽度') return `Unity运行时.取细节层次淡入宽度(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '设细节层次淡入宽度') return `Unity运行时.设细节层次淡入宽度(${target}, ${args[0]}, (float)(${args[1]}))`
      if (this.unity && e.callee.name === '取细节层次渲染器数量') return `Unity运行时.取细节层次渲染器数量(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取细节层次渲染器') return `Unity运行时.取细节层次渲染器(${target}, ${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '取关节位置') return `${target}.jointPosition[0]`
      if (this.unity && e.callee.name === '取关节速度') return `${target}.jointVelocity[0]`
      if (this.unity && e.callee.name === '取关节加速度') return `${target}.jointAcceleration[0]`
      if (this.unity && e.callee.name === '取关节力') return `${target}.jointForce[0]`
      if (this.unity && e.callee.name === '取驱动力') return `${target}.driveForce[0]`
      if (this.unity && e.callee.name === '重置质心') return `${target}.ResetCenterOfMass()`
      if (this.unity && e.callee.name === '重置惯性张量') return `${target}.ResetInertiaTensor()`
      if (this.unity && e.callee.name === '取X驱动') return `Unity运行时.取关节体驱动(${target}, 0)`
      if (this.unity && e.callee.name === '设X驱动') return `Unity运行时.设关节体驱动(${target}, 0, ${args[0]})`
      if (this.unity && e.callee.name === '取Y驱动') return `Unity运行时.取关节体驱动(${target}, 1)`
      if (this.unity && e.callee.name === '设Y驱动') return `Unity运行时.设关节体驱动(${target}, 1, ${args[0]})`
      if (this.unity && e.callee.name === '取Z驱动') return `Unity运行时.取关节体驱动(${target}, 2)`
      if (this.unity && e.callee.name === '设Z驱动') return `Unity运行时.设关节体驱动(${target}, 2, ${args[0]})`
      if (this.unity && e.callee.name === '取视口矩形') return `${target}.rect`
      if (this.unity && e.callee.name === '设视口矩形') return `${target}.rect = ${args[0]}`
      if (this.unity && e.callee.name === '取目标纹理') return `${target}.targetTexture`
      if (this.unity && e.callee.name === '设目标纹理') return `${target}.targetTexture = ${args[0]}`
      if (this.unity && e.callee.name === '取允许HDR') return `${target}.allowHDR`
      if (this.unity && e.callee.name === '设允许HDR') return `${target}.allowHDR = ${args[0]}`
      if (this.unity && e.callee.name === '取允许MSAA') return `${target}.allowMSAA`
      if (this.unity && e.callee.name === '设允许MSAA') return `${target}.allowMSAA = ${args[0]}`
      if (this.unity && e.callee.name === '取使用遮挡剔除') return `${target}.useOcclusionCulling`
      if (this.unity && e.callee.name === '设使用遮挡剔除') return `${target}.useOcclusionCulling = ${args[0]}`
      if (this.unity && e.callee.name === '取深度纹理模式') return `${target}.depthTextureMode`
      if (this.unity && e.callee.name === '设深度纹理模式') return `${target}.depthTextureMode = ${args[0]}`
      if (this.unity && e.callee.name === '取UV矩形') return `${target}.uvRect`
      if (this.unity && e.callee.name === '设UV矩形') return `${target}.uvRect = ${args[0]}`
      if (this.unity && e.callee.name === '取效果颜色') return `${target}.effectColor`
      if (this.unity && e.callee.name === '设效果颜色') return `${target}.effectColor = ${args[0]}`
      if (this.unity && e.callee.name === '取效果距离') return `${target}.effectDistance`
      if (this.unity && e.callee.name === '设效果距离') return `${target}.effectDistance = ${args[0]}`
      if (this.unity && e.callee.name === '取使用图形透明度') return `${target}.useGraphicAlpha`
      if (this.unity && e.callee.name === '设使用图形透明度') return `${target}.useGraphicAlpha = ${args[0]}`
      if (this.unity && e.callee.name === '取矩形') return `${target}.rect`
      if (this.unity && e.callee.name === '取宽') return `${target}.width`
      if (this.unity && e.callee.name === '取高') return `${target}.height`
      if (this.unity && e.callee.name === '取刷新率') return `Unity运行时.取刷新率(${target})`
      if (this.unity && e.callee.name === '设宽') return `${target}.width = (float)(${args[0]})`
      if (this.unity && e.callee.name === '设高') return `${target}.height = (float)(${args[0]})`
      if (this.unity && e.callee.name === '设X') return `${target}.x = (float)(${args[0]})`
      if (this.unity && e.callee.name === '设Y') return `${target}.y = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取命中2D点') return `${target}.point`
      if (this.unity && e.callee.name === '取命中2D法线') return `${target}.normal`
      if (this.unity && e.callee.name === '取命中2D距离') return `${target}.distance`
      if (this.unity && e.callee.name === '取命中2D对象') return `${target}.collider.gameObject`
      if (this.unity && e.callee.name === '取命中2D碰撞体') return `${target}.collider`
      if (this.unity && e.callee.name === '取命中2D比例') return `${target}.fraction`
      if (this.unity && e.callee.name === '取命中2D刚体') return `${target}.rigidbody`
      if (this.unity && e.callee.name === '取命中2D变换') return `${target}.transform`
      if (this.unity && e.callee.name === '取命中点') return `${target}.point`
      if (this.unity && e.callee.name === '取命中法线') return `${target}.normal`
      if (this.unity && e.callee.name === '取命中距离') return `${target}.distance`
      if (this.unity && e.callee.name === '取命中对象') return `${target}.collider.gameObject`
      if (this.unity && e.callee.name === '取命中三角形') return `${target}.triangleIndex`
      if (this.unity && e.callee.name === '取纹理坐标') return `${target}.textureCoord`
      if (this.unity && e.callee.name === '取纹理坐标2') return `${target}.textureCoord2`
      if (this.unity && e.callee.name === '取光照坐标') return `${target}.lightmapCoord`
      if (this.unity && e.callee.name === '取重心坐标') return `${target}.barycentricCoordinate`
      if (this.unity && e.callee.name === '取命中碰撞体') return `${target}.collider`
      if (this.unity && e.callee.name === '取命中刚体') return `${target}.rigidbody`
      if (this.unity && e.callee.name === '取命中变换') return `${target}.transform`
      if (this.unity && e.callee.name === '取对象') return `${target}.gameObject`
      if (this.unity && e.callee.name === '取碰撞体组件') return `${target}.collider`
      if (this.unity && e.callee.name === '取其他碰撞体组件') return `${target}.otherCollider`
      if (this.unity && e.callee.name === '取刚体组件') return `${target}.rigidbody`
      if (this.unity && e.callee.name === '取相对速度') return `${target}.relativeVelocity`
      if (this.unity && e.callee.name === '取碰撞冲量') return `${target}.impulse`
      if (this.unity && e.callee.name === '取接触数量') return `${target}.contactCount`
      if (this.unity && e.callee.name === '取接触点') return `${target}.GetContact(${args[0]}).point`
      if (this.unity && e.callee.name === '取接触法线') return `${target}.GetContact(${args[0]}).normal`
      if (this.unity && e.callee.name === '取接触分离距离') return `${target}.GetContact(${args[0]}).separation`
      if (this.unity && e.callee.name === '取接触此碰撞体') return `${target}.GetContact(${args[0]}).thisCollider`
      if (this.unity && e.callee.name === '取接触其他碰撞体') return `${target}.GetContact(${args[0]}).otherCollider`
      if (this.unity && e.callee.name === '取接触2D分离距离') return `${target}.GetContact(${args[0]}).separation`
      if (this.unity && e.callee.name === '取接触2D碰撞体') return `${target}.GetContact(${args[0]}).collider`
      if (this.unity && e.callee.name === '取接触2D其他碰撞体') return `${target}.GetContact(${args[0]}).otherCollider`
      if (this.unity && e.callee.name === '加向量') return `(${target} + ${args[0]})`
      if (this.unity && e.callee.name === '减向量') return `(${target} - ${args[0]})`
      if (this.unity && e.callee.name === '乘标量') return `(${target} * ${args[0]})`
      if (this.unity && e.callee.name === '取长度') return `${target}.magnitude`
      if (this.unity && e.callee.name === '取平方长度') return `${target}.sqrMagnitude`
      if (this.unity && e.callee.name === '归一化') return `${target}.normalized`
      const vectorType = this.exprType(e.callee.target) === 'Vector2' ? 'Vector2' : 'Vector3'
      if (this.unity && e.callee.name === '投影') return `UnityEngine.${vectorType}.Project(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '反射') return `UnityEngine.${vectorType}.Reflect(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '缩放') return `UnityEngine.${vectorType}.Scale(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '移动朝向') return `UnityEngine.${vectorType}.MoveTowards(${target}, ${args[0]}, (float)(${args[1]}))`
      if (this.unity && e.callee.name === '限制长度') return `UnityEngine.${vectorType}.ClampMagnitude(${target}, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取距离') return `UnityEngine.${vectorType}.Distance(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取点积') return `UnityEngine.${vectorType}.Dot(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取叉积') return `UnityEngine.Vector3.Cross(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取向量角度') return `UnityEngine.${vectorType}.Angle(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取分量最小') return `UnityEngine.${vectorType}.Min(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取分量最大') return `UnityEngine.${vectorType}.Max(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '旋转向量朝向') return `UnityEngine.Vector3.RotateTowards(${target}, ${args[0]}, (float)(${args[1]}), (float)(${args[2]}))`
      if (this.unity && e.callee.name === '取X') return `${target}.x`
      if (this.unity && e.callee.name === '取Y') return `${target}.y`
      if (this.unity && e.callee.name === '取Z') return `${target}.z`
      if (this.unity && e.callee.name === '取W') return `${target}.w`
      if (this.unity && e.callee.name === '取R') return `${target}.r`
      if (this.unity && e.callee.name === '取G') return `${target}.g`
      if (this.unity && e.callee.name === '取B') return `${target}.b`
      if (this.unity && e.callee.name === '取A') return `${target}.a`
      if (this.unity && e.callee.name === '绕点旋转') return `${target}.RotateAround(${args[0]}, ${args[1]}, (float)(${args[2]}))`
      if (this.unity && e.callee.name === '变换方向') return `${target}.TransformDirection(${args[0]})`
      if (this.unity && e.callee.name === '逆变换方向') return `${target}.InverseTransformDirection(${args[0]})`
      if (this.unity && e.callee.name === '变换向量') return `${target}.TransformVector(${args[0]})`
      if (this.unity && e.callee.name === '逆变换向量') return `${target}.InverseTransformVector(${args[0]})`
      if (this.unity && e.callee.name === '变换点') return `${target}.TransformPoint(${args[0]})`
      if (this.unity && e.callee.name === '逆变换点') return `${target}.InverseTransformPoint(${args[0]})`
      if (this.unity && e.callee.name === '取父') return `${target}.parent`
      if (this.unity && e.callee.name === '设父') return `${target}.parent = ${args[0]}`
      if (this.unity && e.callee.name === '设父并保持位置') return `${target}.SetParent(${args[0]}, true)`
      if (this.unity && e.callee.name === '脱离父级') return `${target}.SetParent(null)`
      if (this.unity && e.callee.name === '取根') return `${target}.root`
      if (this.unity && e.callee.name === '是子对象') return `${target}.IsChildOf(${args[0]})`
      if (this.unity && e.callee.name === '取世界缩放') return `${target}.lossyScale`
      if (this.unity && e.callee.name === '取子对象变换') return `${target}.GetChild(${args[0]})`
      if (this.unity && e.callee.name === '取子对象数量') return `${target}.childCount`
      if (this.unity && e.callee.name === '取子对象') return `${target}.GetChild(${args[0]}).gameObject`
      if (this.unity && e.callee.name === '查找子对象') return `${target}.Find(${args[0]})?.gameObject`
      if (this.unity && e.callee.name === '取兄弟索引') return `${target}.GetSiblingIndex()`
      if (this.unity && e.callee.name === '设兄弟索引') return `${target}.SetSiblingIndex(${args[0]})`
      if (this.unity && e.callee.name === '设为首个子对象') return `${target}.SetAsFirstSibling()`
      if (this.unity && e.callee.name === '设为末尾子对象') return `${target}.SetAsLastSibling()`
      if (this.unity && e.callee.name === '脱离所有子级') return `${target}.DetachChildren()`
      if (this.unity && e.callee.name === '取位置') return `${target}.position`
      if (this.unity && e.callee.name === '取局部位置') return `${target}.localPosition`
      if (this.unity && e.callee.name === '设局部位置') return `${target}.localPosition = ${args[0]}`
      if (this.unity && e.callee.name === '设局部位置和旋转') {
        return `${target}.localPosition = ${args[0]}; ${target}.localRotation = Quaternion.Euler(${args[1]})`
      }
      if (this.unity && e.callee.name === '取欧拉角') return `${target}.eulerAngles`
      if (this.unity && e.callee.name === '乘四元数') return `(${target} * ${args[0]})`
      if (this.unity && e.callee.name === '取逆') return `Quaternion.Inverse(${target})`
      if (this.unity && e.callee.name === '取四元数前') return `(${target} * UnityEngine.Vector3.forward)`
      if (this.unity && e.callee.name === '取四元数右') return `(${target} * UnityEngine.Vector3.right)`
      if (this.unity && e.callee.name === '取四元数上') return `(${target} * UnityEngine.Vector3.up)`
      if (this.unity && e.callee.name === '取角度') return `Quaternion.Angle(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '旋转朝向') return `Quaternion.RotateTowards(${target}, ${args[0]}, (float)(${args[1]}))`
      if (this.unity && e.callee.name === '插值') {
        if (this.exprType(e.callee.target) === 'Vector3') {
          return `UnityEngine.Vector3.Lerp(${target}, ${args[0]}, (float)(${args[1]}))`
        }
        if (this.exprType(e.callee.target) === 'Vector2') {
          return `UnityEngine.Vector2.Lerp(${target}, ${args[0]}, (float)(${args[1]}))`
        }
        return `Quaternion.Slerp(${target}, ${args[0]}, (float)(${args[1]}))`
      }
      if (this.unity && e.callee.name === '取旋转') return `${target}.eulerAngles`
      if (this.unity && e.callee.name === '设旋转') return `${target}.eulerAngles = ${args[0]}`
      if (this.unity && e.callee.name === '取变换朝向') return `${target}.rotation`
      if (this.unity && e.callee.name === '设变换朝向') return `${target}.rotation = ${args[0]}`
      if (this.unity && e.callee.name === '取局部旋转') return `${target}.localEulerAngles`
      if (this.unity && e.callee.name === '设局部旋转') return `${target}.localEulerAngles = ${args[0]}`
      if (this.unity && e.callee.name === '取局部朝向') return `${target}.localRotation`
      if (this.unity && e.callee.name === '设局部朝向') return `${target}.localRotation = ${args[0]}`
      if (this.unity && e.callee.name === '取缩放') return `${target}.localScale`
      if (this.unity && e.callee.name === '设缩放') return `${target}.localScale = ${args[0]}`
      if (this.unity && e.callee.name === '取局部缩放') return `${target}.localScale`
      if (this.unity && e.callee.name === '设局部缩放') return `${target}.localScale = ${args[0]}`
      if (this.unity && e.callee.name === '取右') return `${target}.right`
      if (this.unity && e.callee.name === '取上') return `${target}.up`
      if (this.unity && e.callee.name === '取左边界') return `${target}.left`
      if (this.unity && e.callee.name === '设左边界') return `${target}.left = ${args[0]}`
      if (this.unity && e.callee.name === '取右边界') return `${target}.right`
      if (this.unity && e.callee.name === '设右边界') return `${target}.right = ${args[0]}`
      if (this.unity && e.callee.name === '取上边界') return `${target}.top`
      if (this.unity && e.callee.name === '设上边界') return `${target}.top = ${args[0]}`
      if (this.unity && e.callee.name === '取下边界') return `${target}.bottom`
      if (this.unity && e.callee.name === '设下边界') return `${target}.bottom = ${args[0]}`
      if (this.unity && e.callee.name === '取内边距') return `${target}.padding`
      if (this.unity && e.callee.name === '设内边距') return `${target}.padding = ${args[0]}`
      if (this.unity && e.callee.name === '取前') return `${target}.forward`
      if (this.unity && e.callee.name === '设位置') return `${target}.position = ${args[0]}`
      if (this.unity && e.callee.name === '设位置和旋转') {
        return `${target}.SetPositionAndRotation(${args[0]}, Quaternion.Euler(${args[1]}))`
      }
      if (this.unity && e.callee.name === '播放') return `${target}.Play(${args.join(', ')})`
      if (this.unity && e.callee.name === '播放层') return `${target}.Play(${args[0]}, ${args[1]}, (float)(${args[2]}))`
      if (this.unity && e.callee.name === '播放粒子') return `${target}.Play()`
      if (this.unity && e.callee.name === '停止粒子') return `${target}.Stop()`
      if (this.unity && e.callee.name === '暂停粒子') return `${target}.Pause()`
      if (this.unity && e.callee.name === '清空粒子') return `${target}.Clear()`
      if (this.unity && e.callee.name === '取粒子数量') return `${target}.particleCount`
      if (this.unity && e.callee.name === '取粒子播放中') return `${target}.isPlaying`
      if (this.unity && e.callee.name === '取凸') return `${target}.convex`
      if (this.unity && e.callee.name === '设凸') return `${target}.convex = ${args[0]}`
      if (this.unity && e.callee.name === '取网格') return `${target}.mesh`
      if (this.unity && e.callee.name === '设网格') return `${target}.mesh = ${args[0]}`
      if (this.unity && e.callee.name === '取共享网格') return `${target}.sharedMesh`
      if (this.unity && e.callee.name === '设共享网格') return `${target}.sharedMesh = ${args[0]}`
      if (this.unity && e.callee.name === '取根骨骼') return `${target}.rootBone`
      if (this.unity && e.callee.name === '设根骨骼') return `${target}.rootBone = ${args[0]}`
      if (this.unity && e.callee.name === '取更新关闭屏幕') return `${target}.updateWhenOffscreen`
      if (this.unity && e.callee.name === '设更新关闭屏幕') return `${target}.updateWhenOffscreen = ${args[0]}`
      if (this.unity && e.callee.name === '取局部包围盒') return `${target}.localBounds`
      if (this.unity && e.callee.name === '设局部包围盒') return `${target}.localBounds = ${args[0]}`
      if (this.unity && e.callee.name === '取探针强度') return `${target}.intensity`
      if (this.unity && e.callee.name === '设探针强度') return `${target}.intensity = ${args[0]}`
      if (this.unity && e.callee.name === '取探针范围') return `${target}.size`
      if (this.unity && e.callee.name === '设探针范围') return `${target}.size = ${args[0]}`
      if (this.unity && e.callee.name === '取探针中心') return `${target}.center`
      if (this.unity && e.callee.name === '设探针中心') return `${target}.center = ${args[0]}`
      if (this.unity && e.callee.name === '取探针分辨率') return `${target}.resolution`
      if (this.unity && e.callee.name === '设探针分辨率') return `${target}.resolution = ${args[0]}`
      if (this.unity && e.callee.name === '取探针盒投影') return `${target}.boxProjection`
      if (this.unity && e.callee.name === '设探针盒投影') return `${target}.boxProjection = ${args[0]}`
      if (this.unity && e.callee.name === '取探针裁剪面近') return `${target}.nearClipPlane`
      if (this.unity && e.callee.name === '设探针裁剪面近') return `${target}.nearClipPlane = ${args[0]}`
      if (this.unity && e.callee.name === '取探针裁剪面远') return `${target}.farClipPlane`
      if (this.unity && e.callee.name === '设探针裁剪面远') return `${target}.farClipPlane = ${args[0]}`
      if (this.unity && e.callee.name === '取探针阴影距离') return `${target}.shadowDistance`
      if (this.unity && e.callee.name === '设探针阴影距离') return `${target}.shadowDistance = ${args[0]}`
      if (this.unity && e.callee.name === '取探针清除标志') return `${target}.clearFlags`
      if (this.unity && e.callee.name === '设探针清除标志') return `${target}.clearFlags = ${args[0]}`
      if (this.unity && e.callee.name === '取探针背景色') return `${target}.backgroundColor`
      if (this.unity && e.callee.name === '设探针背景色') return `${target}.backgroundColor = ${args[0]}`
      if (this.unity && e.callee.name === '取探针时间切片模式') return `${target}.timeSlicingMode`
      if (this.unity && e.callee.name === '设探针时间切片模式') return `${target}.timeSlicingMode = ${args[0]}`
      if (this.unity && e.callee.name === '取探针刷新模式') return `${target}.refreshMode`
      if (this.unity && e.callee.name === '设探针刷新模式') return `${target}.refreshMode = ${args[0]}`
      if (this.unity && e.callee.name === '取探针模式') return `${target}.mode`
      if (this.unity && e.callee.name === '设探针模式') return `${target}.mode = ${args[0]}`
      if (this.unity && e.callee.name === '取探针HDR') return `${target}.hdr`
      if (this.unity && e.callee.name === '设探针HDR') return `${target}.hdr = ${args[0]}`
      if (this.unity && e.callee.name === '取探针混合距离') return `${target}.blendDistance`
      if (this.unity && e.callee.name === '设探针混合距离') return `${target}.blendDistance = ${args[0]}`
      if (this.unity && e.callee.name === '取探针重要性') return `${target}.importance`
      if (this.unity && e.callee.name === '设探针重要性') return `${target}.importance = ${args[0]}`
      if (this.unity && e.callee.name === '取布料启用') return `${target}.enabled`
      if (this.unity && e.callee.name === '设布料启用') return `${target}.enabled = ${args[0]}`
      if (this.unity && e.callee.name === '取布料阻尼') return `${target}.damping`
      if (this.unity && e.callee.name === '设布料阻尼') return `${target}.damping = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取布料刚度') return `${target}.stiffnessFrequency`
      if (this.unity && e.callee.name === '设布料刚度') return `${target}.stiffnessFrequency = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取布料弯曲刚度') return `${target}.bendingStiffness`
      if (this.unity && e.callee.name === '设布料弯曲刚度') return `${target}.bendingStiffness = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取布料拉伸刚度') return `${target}.stretchingStiffness`
      if (this.unity && e.callee.name === '设布料拉伸刚度') return `${target}.stretchingStiffness = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取布料摩擦力') return `${target}.friction`
      if (this.unity && e.callee.name === '设布料摩擦力') return `${target}.friction = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取布料碰撞质量') return `${target}.collisionMassScale`
      if (this.unity && e.callee.name === '设布料碰撞质量') return `${target}.collisionMassScale = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取布料外部加速度') return `${target}.externalAcceleration`
      if (this.unity && e.callee.name === '设布料外部加速度') return `${target}.externalAcceleration = ${args[0]}`
      if (this.unity && e.callee.name === '取布料随机加速度') return `${target}.randomAcceleration`
      if (this.unity && e.callee.name === '设布料随机加速度') return `${target}.randomAcceleration = ${args[0]}`
      if (this.unity && e.callee.name === '取布料使用重力') return `${target}.useGravity`
      if (this.unity && e.callee.name === '设布料使用重力') return `${target}.useGravity = ${args[0]}`
      if (this.unity && e.callee.name === '取布料自碰撞距离') return `${target}.selfCollisionDistance`
      if (this.unity && e.callee.name === '设布料自碰撞距离') return `${target}.selfCollisionDistance = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取布料自碰撞刚度') return `${target}.selfCollisionStiffness`
      if (this.unity && e.callee.name === '设布料自碰撞刚度') return `${target}.selfCollisionStiffness = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取布料睡眠阈值') return `${target}.sleepThreshold`
      if (this.unity && e.callee.name === '设布料睡眠阈值') return `${target}.sleepThreshold = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取布料求解器频率') return `${target}.clothSolverFrequency`
      if (this.unity && e.callee.name === '设布料求解器频率') return `${target}.clothSolverFrequency = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取布料世界速度') return `${target}.worldVelocityScale`
      if (this.unity && e.callee.name === '设布料世界速度') return `${target}.worldVelocityScale = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取布料世界加速度') return `${target}.worldAccelerationScale`
      if (this.unity && e.callee.name === '设布料世界加速度') return `${target}.worldAccelerationScale = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取蒙皮质量') return `${target}.quality`
      if (this.unity && e.callee.name === '设蒙皮质量') return `${target}.quality = ${args[0]}`
      if (this.unity && e.callee.name === '取混合形状数量') return `${target}.sharedMesh.blendShapeCount`
      if (this.unity && e.callee.name === '取混合形状名称') return `${target}.sharedMesh.GetBlendShapeName(${args[0]})`
      if (this.unity && e.callee.name === '取混合形状索引') return `${target}.sharedMesh.GetBlendShapeIndex(${args[0]})`
      if (this.unity && e.callee.name === '取混合形状权重') return `${target}.GetBlendShapeWeight(${args[0]})`
      if (this.unity && e.callee.name === '设混合形状权重') return `${target}.SetBlendShapeWeight(${args[0]}, (float)(${args[1]}))`
      if (this.unity && e.callee.name === '取顶点数') return `${target}.vertexCount`
      if (this.unity && e.callee.name === '取顶点') return `Unity运行时.取网格顶点(${target})`
      if (this.unity && e.callee.name === '设顶点') return `Unity运行时.设网格顶点(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取三角形') return `Unity运行时.取网格三角形(${target})`
      if (this.unity && e.callee.name === '设三角形') return `Unity运行时.设网格三角形(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取UV') return `Unity运行时.取网格UV(${target})`
      if (this.unity && e.callee.name === '设UV') return `Unity运行时.设网格UV(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取顶点颜色') return `Unity运行时.取网格颜色(${target})`
      if (this.unity && e.callee.name === '设顶点颜色') return `Unity运行时.设网格颜色(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取法线') return `Unity运行时.取网格法线(${target})`
      if (this.unity && e.callee.name === '设法线') return `Unity运行时.设网格法线(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取切线') return `Unity运行时.取网格切线(${target})`
      if (this.unity && e.callee.name === '设切线') return `Unity运行时.设网格切线(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取子网格数') return `${target}.subMeshCount`
      if (this.unity && e.callee.name === '设子网格数') return `${target}.subMeshCount = ${args[0]}`
      if (this.unity && e.callee.name === '取子网格三角形') return `Unity运行时.取网格子网格三角形(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '设子网格三角形') return `Unity运行时.设网格子网格三角形(${target}, ${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '取索引格式') return `${target}.indexFormat`
      if (this.unity && e.callee.name === '设索引格式') return `${target}.indexFormat = ${args[0]}`
      if (this.unity && e.callee.name === '标记动态') return `${target}.MarkDynamic()`
      if (this.unity && e.callee.name === '取包围盒') return `${target}.bounds`
      if (this.unity && e.callee.name === '设包围盒') return `${target}.bounds = ${args[0]}`
      if (this.unity && e.callee.name === '取盒中心') return `${target}.center`
      if (this.unity && e.callee.name === '设盒中心') return `${target}.center = ${args[0]}`
      if (this.unity && e.callee.name === '取盒尺寸') return `${target}.size`
      if (this.unity && e.callee.name === '设盒尺寸') return `${target}.size = ${args[0]}`
      if (this.unity && e.callee.name === '取盒最小') return `${target}.min`
      if (this.unity && e.callee.name === '设盒最小') return `${target}.min = ${args[0]}`
      if (this.unity && e.callee.name === '取盒最大') return `${target}.max`
      if (this.unity && e.callee.name === '设盒最大') return `${target}.max = ${args[0]}`
      if (this.unity && e.callee.name === '包含点') return `${target}.Contains(${args[0]})`
      if (this.unity && e.callee.name === '扩展') return `${target}.Expand(${args[0]})`
      if (this.unity && e.callee.name === '加密点') return `${target}.Encapsulate(${args[0]})`
      if (this.unity && e.callee.name === '设定最小最大') return `${target}.SetMinMax(${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '重新计算法线') return `${target}.RecalculateNormals()`
      if (this.unity && e.callee.name === '重新计算切线') return `${target}.RecalculateTangents()`
      if (this.unity && e.callee.name === '重新计算包围盒') return `${target}.RecalculateBounds()`
      if (this.unity && e.callee.name === '清除网格') return `${target}.Clear()`
      if (this.unity && e.callee.name === '卸载') return `${target}.Unload(${args[0]})`
      if (this.unity && e.callee.name === '手动发射') return `${target}.Emit(${args[0]})`
      if (this.unity && e.callee.name === '取播放速度') return `${target}.playbackSpeed`
      if (this.unity && e.callee.name === '设播放速度') return `${target}.playbackSpeed = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取粒子运行') return `${target}.isPlaying`
      if (this.unity && e.callee.name === '取粒子暂停') return `${target}.isPaused`
      if (this.unity && e.callee.name === '取粒子时间') return `${target}.time`
      if (this.unity && e.callee.name === '模拟粒子') return `${target}.Simulate((float)(${args[0]}), ${args[1]}, ${args[2]})`
      if (this.unity && e.callee.name === '取粒子停止') return `${target}.isStopped`
      if (this.unity && e.callee.name === '取粒子发射') return `Unity运行时.取粒子发射(${target})`
      if (this.unity && e.callee.name === '设粒子发射') return `Unity运行时.设粒子发射(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子循环') return `Unity运行时.取粒子循环(${target})`
      if (this.unity && e.callee.name === '设粒子循环') return `Unity运行时.设粒子循环(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子启动速度') return `Unity运行时.取粒子启动速度(${target})`
      if (this.unity && e.callee.name === '设粒子启动速度') return `Unity运行时.设粒子启动速度(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子启动寿命') return `Unity运行时.取粒子启动寿命(${target})`
      if (this.unity && e.callee.name === '设粒子启动寿命') return `Unity运行时.设粒子启动寿命(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子启动大小') return `Unity运行时.取粒子启动大小(${target})`
      if (this.unity && e.callee.name === '设粒子启动大小') return `Unity运行时.设粒子启动大小(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子重力影响') return `Unity运行时.取粒子重力影响(${target})`
      if (this.unity && e.callee.name === '设粒子重力影响') return `Unity运行时.设粒子重力影响(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子启动颜色') return `Unity运行时.取粒子启动颜色(${target})`
      if (this.unity && e.callee.name === '设粒子启动颜色') return `Unity运行时.设粒子启动颜色(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子形状') return `Unity运行时.取粒子形状(${target})`
      if (this.unity && e.callee.name === '设粒子形状') return `Unity运行时.设粒子形状(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子最大数量') return `Unity运行时.取粒子最大数量(${target})`
      if (this.unity && e.callee.name === '设粒子最大数量') return `Unity运行时.设粒子最大数量(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子模拟空间') return `Unity运行时.取粒子模拟空间(${target})`
      if (this.unity && e.callee.name === '设粒子模拟空间') return `Unity运行时.设粒子模拟空间(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子缩放模式') return `Unity运行时.取粒子缩放模式(${target})`
      if (this.unity && e.callee.name === '设粒子缩放模式') return `Unity运行时.设粒子缩放模式(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子唤醒播放') return `Unity运行时.取粒子唤醒播放(${target})`
      if (this.unity && e.callee.name === '设粒子唤醒播放') return `Unity运行时.设粒子唤醒播放(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子发射速率') return `Unity运行时.取粒子发射速率(${target})`
      if (this.unity && e.callee.name === '设粒子发射速率') return `Unity运行时.设粒子发射速率(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子发射距离速率') return `Unity运行时.取粒子发射距离速率(${target})`
      if (this.unity && e.callee.name === '设粒子发射距离速率') return `Unity运行时.设粒子发射距离速率(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子启动旋转') return `Unity运行时.取粒子启动旋转(${target})`
      if (this.unity && e.callee.name === '设粒子启动旋转') return `Unity运行时.设粒子启动旋转(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子启动延迟') return `Unity运行时.取粒子启动延迟(${target})`
      if (this.unity && e.callee.name === '设粒子启动延迟') return `Unity运行时.设粒子启动延迟(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子预热') return `Unity运行时.取粒子预热(${target})`
      if (this.unity && e.callee.name === '设粒子预热') return `Unity运行时.设粒子预热(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子模拟速度') return `Unity运行时.取粒子模拟速度(${target})`
      if (this.unity && e.callee.name === '设粒子模拟速度') return `Unity运行时.设粒子模拟速度(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子持续时间') return `Unity运行时.取粒子持续时间(${target})`
      if (this.unity && e.callee.name === '取粒子自动随机种子') return `Unity运行时.取粒子自动随机种子(${target})`
      if (this.unity && e.callee.name === '设粒子自动随机种子') return `Unity运行时.设粒子自动随机种子(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子随机种子') return `Unity运行时.取粒子随机种子(${target})`
      if (this.unity && e.callee.name === '设粒子随机种子') return `Unity运行时.设粒子随机种子(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子停止动作') return `Unity运行时.取粒子停止动作(${target})`
      if (this.unity && e.callee.name === '设粒子停止动作') return `Unity运行时.设粒子停止动作(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子剔除模式') return `Unity运行时.取粒子剔除模式(${target})`
      if (this.unity && e.callee.name === '设粒子剔除模式') return `Unity运行时.设粒子剔除模式(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子形状半径') return `Unity运行时.取粒子形状半径(${target})`
      if (this.unity && e.callee.name === '设粒子形状半径') return `Unity运行时.设粒子形状半径(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取粒子形状角度') return `Unity运行时.取粒子形状角度(${target})`
      if (this.unity && e.callee.name === '设粒子形状角度') return `Unity运行时.设粒子形状角度(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '停止动画') return `${target}.StopPlayback()`
      if (this.unity && e.callee.name === '停止声音') return `${target}.Stop()`
      if (this.unity && e.callee.name === '暂停声音') return `${target}.Pause()`
      if (this.unity && e.callee.name === '继续声音') return `${target}.UnPause()`
      if (this.unity && e.callee.name === '播放音频') return `${target}.PlayOneShot(${args[0]})`
      if (this.unity && e.callee.name === '播放音频音量') return `${target}.PlayOneShot(${args[0]}, (float)(${args[1]}))`
      if (this.unity && e.callee.name === '取输出混合器组') return `${target}.outputAudioMixerGroup`
      if (this.unity && e.callee.name === '设输出混合器组') return `${target}.outputAudioMixerGroup = ${args[0]}`
      if (this.unity && e.callee.name === '取音频片段') return `${target}.clip`
      if (this.unity && e.callee.name === '取忽略监听音量') return `${target}.ignoreListenerVolume`
      if (this.unity && e.callee.name === '设忽略监听音量') return `${target}.ignoreListenerVolume = ${args[0]}`
      if (this.unity && e.callee.name === '取绕过效果') return `${target}.bypassEffects`
      if (this.unity && e.callee.name === '设绕过效果') return `${target}.bypassEffects = ${args[0]}`
      if (this.unity && e.callee.name === '取绕过监听效果') return `${target}.bypassListenerEffects`
      if (this.unity && e.callee.name === '设绕过监听效果') return `${target}.bypassListenerEffects = ${args[0]}`
      if (this.unity && e.callee.name === '取绕过混响区') return `${target}.bypassReverbZones`
      if (this.unity && e.callee.name === '设绕过混响区') return `${target}.bypassReverbZones = ${args[0]}`
      if (this.unity && e.callee.name === '设音频片段') return `${target}.clip = ${args[0]}`
      if (this.unity && e.callee.name === '取空间混合') return `${target}.spatialBlend`
      if (this.unity && e.callee.name === '设空间混合') return `${target}.spatialBlend = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取多普勒') return `${target}.dopplerLevel`
      if (this.unity && e.callee.name === '设多普勒') return `${target}.dopplerLevel = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取最小距离') return `${target}.minDistance`
      if (this.unity && e.callee.name === '设最小距离') return `${target}.minDistance = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取最大距离') return `${target}.maxDistance`
      if (this.unity && e.callee.name === '设最大距离') return `${target}.maxDistance = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取优先级') return `${target}.priority`
      if (this.unity && e.callee.name === '设优先级') return `${target}.priority = ${args[0]}`
      if (this.unity && e.callee.name === '取声道') return `${target}.panStereo`
      if (this.unity && e.callee.name === '设声道') return `${target}.panStereo = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取混响混合') return `${target}.reverbZoneMix`
      if (this.unity && e.callee.name === '设混响混合') return `${target}.reverbZoneMix = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取空间化') return `${target}.spatialize`
      if (this.unity && e.callee.name === '设空间化') return `${target}.spatialize = ${args[0]}`
      if (this.unity && e.callee.name === '取扩散') return `${target}.spread`
      if (this.unity && e.callee.name === '设扩散') return `${target}.spread = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取滚降模式') return `${target}.rolloffMode`
      if (this.unity && e.callee.name === '设滚降模式') return `${target}.rolloffMode = ${args[0]}`
      if (this.unity && e.callee.name === '取混合器音量') return `Unity运行时.取混合器音量(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '设混合器音量') return `${target}.SetFloat(${args[0]}, (float)(${args[1]}))`
      if (this.unity && e.callee.name === '查找快照') return `${target}.FindSnapshot(${args[0]})`
      if (this.unity && e.callee.name === '查找组') return `new List<UnityEngine.Audio.AudioMixerGroup>(${target}.FindMatchingGroups(${args[0]}))`
      if (this.unity && e.callee.name === '取混合器更新模式') return `${target}.updateMode`
      if (this.unity && e.callee.name === '设混合器更新模式') return `${target}.updateMode = ${args[0]}`
      if (this.unity && e.callee.name === '取混合器输出组') return `${target}.outputAudioMixerGroup`
      if (this.unity && e.callee.name === '设混合器输出组') return `${target}.outputAudioMixerGroup = ${args[0]}`
      if (this.unity && e.callee.name === '取音频混合器') return `${target}.audioMixer`
      if (this.unity && e.callee.name === '取快照混合器') return `${target}.audioMixer`
      if (this.unity && e.callee.name === '过渡到') return `${target}.TransitionTo((float)(${args[0]}))`
      if (this.unity && e.callee.name === '取播放时间') return `${target}.time`
      if (this.unity && e.callee.name === '设播放时间') return `${target}.time = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取时间采样') return `${target}.timeSamples`
      if (this.unity && e.callee.name === '设时间采样') return `${target}.timeSamples = ${args[0]}`
      if (this.unity && e.callee.name === '取忽略监听暂停') return `${target}.ignoreListenerPause`
      if (this.unity && e.callee.name === '设忽略监听暂停') return `${target}.ignoreListenerPause = ${args[0]}`
      if (this.unity && e.callee.name === '取音频唤醒播放') return `${target}.playOnAwake`
      if (this.unity && e.callee.name === '设音频唤醒播放') return `${target}.playOnAwake = ${args[0]}`
      if (this.unity && e.callee.name === '取进度') return `${target}.progress`
      if (this.unity && e.callee.name === '取完成') return `${target}.isDone`
      if (this.unity && e.callee.name === '取允许场景激活') return `${target}.allowSceneActivation`
      if (this.unity && e.callee.name === '设允许场景激活') return `${target}.allowSceneActivation = ${args[0]}`
      if (this.unity && e.callee.name === '取加载优先级') return `${target}.priority`
      if (this.unity && e.callee.name === '设加载优先级') return `${target}.priority = ${args[0]}`
      if (this.unity && e.callee.name === '允许激活') return `${target}.allowSceneActivation = true`
      if (this.unity && e.callee.name === '设置触发器') return `${target}.SetTrigger(${args[0]})`
      if (this.unity && e.callee.name === '重置触发器') return `${target}.ResetTrigger(${args[0]})`
      if (this.unity && e.callee.name === '取根位置') return `${target}.rootPosition`
      if (this.unity && e.callee.name === '设根位置') return `${target}.rootPosition = ${args[0]}`
      if (this.unity && e.callee.name === '取根旋转') return `${target}.rootRotation`
      if (this.unity && e.callee.name === '设根旋转') return `${target}.rootRotation = ${args[0]}`
      if (this.unity && e.callee.name === '设置浮点参数') return `${target}.SetFloat(${args[0]}, (float)(${args[1]}))`
      if (this.unity && e.callee.name === '设置浮点参数平滑') return `${target}.SetFloat(${args[0]}, (float)(${args[1]}), (float)(${args[2]}), (float)(${args[3]}))`
      if (this.unity && e.callee.name === '设置整数参数') return `${target}.SetInteger(${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '设置真假参数') return `${target}.SetBool(${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '取浮点参数') return `${target}.GetFloat(${args[0]})`
      if (this.unity && e.callee.name === '取整数参数') return `${target}.GetInteger(${args[0]})`
      if (this.unity && e.callee.name === '取真假参数') return `${target}.GetBool(${args[0]})`
      if (this.unity && e.callee.name === '取应用根运动') return `${target}.applyRootMotion`
      if (this.unity && e.callee.name === '设应用根运动') return `${target}.applyRootMotion = ${args[0]}`
      if (this.unity && e.callee.name === '取更新模式') return `${target}.updateMode`
      if (this.unity && e.callee.name === '设更新模式') return `Unity运行时.设更新模式(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取剔除模式') return `${target}.cullingMode`
      if (this.unity && e.callee.name === '设剔除模式') return `${target}.cullingMode = ${args[0]}`
      if (this.unity && e.callee.name === '取动画速度') return `${target}.speed`
      if (this.unity && e.callee.name === '设动画速度') return `${target}.speed = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取层权重') return `${target}.GetLayerWeight(${args[0]})`
      if (this.unity && e.callee.name === '设层权重') return `${target}.SetLayerWeight(${args[0]}, (float)(${args[1]}))`
      if (this.unity && e.callee.name === '取层数') return `${target}.layerCount`
      if (this.unity && e.callee.name === '取层名') return `${target}.GetLayerName(${args[0]})`
      if (this.unity && e.callee.name === '取层索引') return `${target}.GetLayerIndex(${args[0]})`
      if (this.unity && e.callee.name === '取当前动画哈希') return `${target}.GetCurrentAnimatorStateInfo(${args[0]}).fullPathHash`
      if (this.unity && e.callee.name === '取当前动画进度') return `${target}.GetCurrentAnimatorStateInfo(${args[0]}).normalizedTime`
      if (this.unity && e.callee.name === '取当前动画长度') return `${target}.GetCurrentAnimatorStateInfo(${args[0]}).length`
      if (this.unity && e.callee.name === '取当前动画是否') return `${target}.GetCurrentAnimatorStateInfo(${args[0]}).IsName(${args[1]})`
      if (this.unity && e.callee.name === '取当前动画过渡') return `${target}.IsInTransition(${args[0]})`
      if (this.unity && e.callee.name === '取当前动画片段数量') return `${target}.GetCurrentAnimatorClipInfoCount(${args[0]})`
      if (this.unity && e.callee.name === '取当前动画片段名') return `${target}.GetCurrentAnimatorClipInfo(${args[0]})[${args[1]}].clip.name`
      if (this.unity && e.callee.name === '取当前动画片段权重') return `${target}.GetCurrentAnimatorClipInfo(${args[0]})[${args[1]}].weight`
      if (this.unity && e.callee.name === '取下一动画片段数量') return `${target}.GetNextAnimatorClipInfoCount(${args[0]})`
      if (this.unity && e.callee.name === '取下一动画片段名') return `${target}.GetNextAnimatorClipInfo(${args[0]})[${args[1]}].clip.name`
      if (this.unity && e.callee.name === '取下一动画片段权重') return `${target}.GetNextAnimatorClipInfo(${args[0]})[${args[1]}].weight`
      if (this.unity && e.callee.name === '添加关键帧') return `${target}.AddKey(new UnityEngine.Keyframe((float)(${args[0]}), (float)(${args[1]})))`
      if (this.unity && e.callee.name === '删除关键帧') return `${target}.RemoveKey(${args[0]})`
      if (this.unity && e.callee.name === '移动关键帧') return `Unity运行时.移动动画关键帧(${target}, ${args[0]}, (float)(${args[1]}))`
      if (this.unity && e.callee.name === '设关键帧切线') return `Unity运行时.设动画关键帧切线(${target}, ${args[0]}, (float)(${args[1]}), (float)(${args[2]}))`
      if (this.unity && e.callee.name === '清除关键帧') return `${target}.keys = System.Array.Empty<UnityEngine.Keyframe>()`
      if (this.unity && e.callee.name === '取关键帧数量') return `${target}.length`
      if (this.unity && e.callee.name === '取关键帧时间') return `${target}.keys[${args[0]}].time`
      if (this.unity && e.callee.name === '取关键帧值') return `${target}.keys[${args[0]}].value`
      if (this.unity && e.callee.name === '求值') return `${target}.Evaluate((float)(${args[0]}))`
      if (this.unity && e.callee.name === '平滑切线') return `${target}.SmoothTangents(${args[0]}, 0f)`
      if (this.unity && e.callee.name === '取前循环模式') return `${target}.preWrapMode`
      if (this.unity && e.callee.name === '设前循环模式') return `${target}.preWrapMode = ${args[0]}`
      if (this.unity && e.callee.name === '取后循环模式') return `${target}.postWrapMode`
      if (this.unity && e.callee.name === '设后循环模式') return `${target}.postWrapMode = ${args[0]}`
      if (this.unity && e.callee.name === '取动画参数数量') return `${target}.parameterCount`
      if (this.unity && e.callee.name === '取动画参数名') return `${target}.GetParameter(${args[0]}).name`
      if (this.unity && e.callee.name === '取动画参数类型') return `${target}.GetParameter(${args[0]}).type`
      if (this.unity && e.callee.name === '交叉淡入') return `${target}.CrossFade(${args[0]}, (float)(${args[1]}))`
      if (this.unity && e.callee.name === '交叉淡入层') return `${target}.CrossFade(${args[0]}, (float)(${args[1]}), ${args[2]}, (float)(${args[3]}))`
      if (this.unity && e.callee.name === '交叉淡入固定') return `${target}.CrossFadeInFixedTime(${args[0]}, (float)(${args[1]}), ${args[2]})`
      if (this.unity && e.callee.name === '设IK位置') return `${target}.SetIKPosition(${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '设IK旋转') return `${target}.SetIKRotation(${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '设IK位置权重') return `${target}.SetIKPositionWeight(${args[0]}, (float)(${args[1]}))`
      if (this.unity && e.callee.name === '设IK旋转权重') return `${target}.SetIKRotationWeight(${args[0]}, (float)(${args[1]}))`
      if (this.unity && e.callee.name === '取IK位置') return `${target}.GetIKPosition(${args[0]})`
      if (this.unity && e.callee.name === '取IK旋转') return `${target}.GetIKRotation(${args[0]})`
      if (this.unity && e.callee.name === '设看向位置') return `${target}.SetLookAtPosition(${args[0]})`
      if (this.unity && e.callee.name === '设看向权重') return `${target}.SetLookAtWeight((float)(${args[0]}))`
      if (this.unity && e.callee.name === '取音量') return `${target}.volume`
      if (this.unity && e.callee.name === '设音量') return `${target}.volume = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取循环') return `${target}.loop`
      if (this.unity && e.callee.name === '设循环') return `${target}.loop = ${args[0]}`
      if (this.unity && e.callee.name === '取音高') return `${target}.pitch`
      if (this.unity && e.callee.name === '设音高') return `${target}.pitch = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取静音') return `${target}.mute`
      if (this.unity && e.callee.name === '设静音') return `${target}.mute = ${args[0]}`
      if (this.unity && e.callee.name === '取正在播放') return `${target}.isPlaying`
      if (this.unity && e.callee.name === '移动') return `${target}.Move(${args[0]})`
      if (this.unity && e.callee.name === '移动并取碰撞') return `${target}.Move(${args[0]})`
      if (this.unity && e.callee.name === '简单移动') return `${target}.SimpleMove(${args[0]})`
      if (this.unity && e.callee.name === '简单移动并取着地') return `${target}.SimpleMove(${args[0]})`
      if (this.unity && e.callee.name === '取碰撞标志') return `${target}.collisionFlags`
      if (this.unity && e.callee.name === '取重叠恢复') return `${target}.enableOverlapRecovery`
      if (this.unity && e.callee.name === '设重叠恢复') return `${target}.enableOverlapRecovery = ${args[0]}`
      if (this.unity && e.callee.name === '着地') return `${target}.isGrounded`
      if (this.unity && e.callee.name === '取皮肤宽度') return `${target}.skinWidth`
      if (this.unity && e.callee.name === '设皮肤宽度') return `${target}.skinWidth = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取最小移动距离') return `${target}.minMoveDistance`
      if (this.unity && e.callee.name === '设最小移动距离') return `${target}.minMoveDistance = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取检测碰撞') return `${target}.detectCollisions`
      if (this.unity && e.callee.name === '设检测碰撞') return `${target}.detectCollisions = ${args[0]}`
      if (this.unity && e.callee.name === '取坡度限制') return `${target}.slopeLimit`
      if (this.unity && e.callee.name === '设坡度限制') return `${target}.slopeLimit = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取台阶偏移') return `${target}.stepOffset`
      if (this.unity && e.callee.name === '设台阶偏移') return `${target}.stepOffset = (float)(${args[0]})`
      if (this.unity && e.callee.name === '设目的地') return `${target}.SetDestination(${args[0]})`
      if (this.unity && e.callee.name === '取剩余距离') return `${target}.remainingDistance`
      if (this.unity && e.callee.name === '取移动速度') return `${target}.speed`
      if (this.unity && e.callee.name === '设移动速度') return `${target}.speed = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取停止距离') return `${target}.stoppingDistance`
      if (this.unity && e.callee.name === '设停止距离') return `${target}.stoppingDistance = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取加速度') return `${target}.acceleration`
      if (this.unity && e.callee.name === '设加速度') return `${target}.acceleration = (float)(${args[0]})`
      if (this.unity && e.callee.name === '停止导航') return `${target}.isStopped = true`
      if (this.unity && e.callee.name === '恢复导航') return `${target}.isStopped = false`
      if (this.unity && e.callee.name === '取路径待定') return `${target}.pathPending`
      if (this.unity && e.callee.name === '取有路径') return `${target}.hasPath`
      if (this.unity && e.callee.name === '取期望速度') return `${target}.desiredVelocity`
      if (this.unity && e.callee.name === '取地形数据') return `${target}.terrainData`
      if (this.unity && e.callee.name === '设地形数据') return `${target}.terrainData = ${args[0]}`
      if (this.unity && e.callee.name === '取基础贴图距离') return `${target}.basemapDistance`
      if (this.unity && e.callee.name === '设基础贴图距离') return `${target}.basemapDistance = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取树距离') return `${target}.treeDistance`
      if (this.unity && e.callee.name === '设树距离') return `${target}.treeDistance = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取细节距离') return `${target}.detailObjectDistance`
      if (this.unity && e.callee.name === '设细节距离') return `${target}.detailObjectDistance = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取高度图误差') return `${target}.heightmapPixelError`
      if (this.unity && e.callee.name === '设高度图误差') return `${target}.heightmapPixelError = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取绘制树木') return `${target}.drawTreesAndFoliage`
      if (this.unity && e.callee.name === '设绘制树木') return `${target}.drawTreesAndFoliage = ${args[0]}`
      if (this.unity && e.callee.name === '取绘制高度图') return `${target}.drawHeightmap`
      if (this.unity && e.callee.name === '设绘制高度图') return `${target}.drawHeightmap = ${args[0]}`
      if (this.unity && e.callee.name === '取绘制实例') return `${target}.drawInstanced`
      if (this.unity && e.callee.name === '设绘制实例') return `${target}.drawInstanced = ${args[0]}`
      if (this.unity && e.callee.name === '取树广告牌距离') return `${target}.treeBillboardDistance`
      if (this.unity && e.callee.name === '设树广告牌距离') return `${target}.treeBillboardDistance = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取树交叉淡出长度') return `${target}.treeCrossFadeLength`
      if (this.unity && e.callee.name === '设树交叉淡出长度') return `${target}.treeCrossFadeLength = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取树最大完整LOD数') return `${target}.treeMaximumFullLODCount`
      if (this.unity && e.callee.name === '设树最大完整LOD数') return `${target}.treeMaximumFullLODCount = ${args[0]}`
      if (this.unity && e.callee.name === '取细节对象密度') return `${target}.detailObjectDensity`
      if (this.unity && e.callee.name === '设细节对象密度') return `${target}.detailObjectDensity = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取地形尺寸') return `${target}.size`
      if (this.unity && e.callee.name === '设地形尺寸') return `${target}.size = ${args[0]}`
      if (this.unity && ['取高度图宽度', '取高度图高度', '取高度图分辨率'].includes(e.callee.name)) return `${target}.heightmapResolution`
      if (this.unity && e.callee.name === '设高度图分辨率') return `${target}.heightmapResolution = ${args[0]}`
      if (this.unity && e.callee.name === '取高度图点') return `${target}.GetHeight(${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '设高度图点') return `Unity运行时.设高度图点(${target}, ${args.join(', ')})`
      if (this.unity && e.callee.name === '取高度图数据') return `Unity运行时.取地形高度图(${target})`
      if (this.unity && e.callee.name === '设高度图数据') return `Unity运行时.设地形高度图(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取路径') return `Unity运行时.取导航路径(${target})`
      if (this.unity && e.callee.name === '取路径状态') return `${target}.pathStatus`
      if (this.unity && e.callee.name === '取在导航网格') return `${target}.isOnNavMesh`
      if (this.unity && e.callee.name === '重置路径') return `${target}.ResetPath()`
      if (this.unity && e.callee.name === '取更新位置') return `${target}.updatePosition`
      if (this.unity && e.callee.name === '设更新位置') return `${target}.updatePosition = ${args[0]}`
      if (this.unity && e.callee.name === '取更新旋转') return `${target}.updateRotation`
      if (this.unity && e.callee.name === '设更新旋转') return `${target}.updateRotation = ${args[0]}`
      if (this.unity && e.callee.name === '取避障优先级') return `${target}.avoidancePriority`
      if (this.unity && e.callee.name === '设避障优先级') return `${target}.avoidancePriority = (int)(${args[0]})`
      if (this.unity && e.callee.name === '取基础偏移') return `${target}.baseOffset`
      if (this.unity && e.callee.name === '取导航半径') return `${target}.radius`
      if (this.unity && e.callee.name === '设导航半径') return `${target}.radius = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取导航高度') return `${target}.height`
      if (this.unity && e.callee.name === '设导航高度') return `${target}.height = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取自动重新寻路') return `${target}.autoRepath`
      if (this.unity && e.callee.name === '设自动重新寻路') return `${target}.autoRepath = ${args[0]}`
      if (this.unity && e.callee.name === '取代理类型ID') return `${target}.agentTypeID`
      if (this.unity && e.callee.name === '设代理类型ID') return `${target}.agentTypeID = ${args[0]}`
      if (this.unity && e.callee.name === '设基础偏移') return `${target}.baseOffset = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取自动刹车') return `${target}.autoBraking`
      if (this.unity && e.callee.name === '设自动刹车') return `${target}.autoBraking = ${args[0]}`
      if (this.unity && e.callee.name === '取避障类型') return `${target}.obstacleAvoidanceType`
      if (this.unity && e.callee.name === '设避障类型') return `${target}.obstacleAvoidanceType = ${args[0]}`
      if (this.unity && e.callee.name === '取避让层遮罩') return `${target}.avoidanceLayerMask`
      if (this.unity && e.callee.name === '设避让层遮罩') return `${target}.avoidanceLayerMask = ${args[0]}`
      if (this.unity && e.callee.name === '取区域遮罩') return `${target}.areaMask`
      if (this.unity && e.callee.name === '设区域遮罩') return `${target}.areaMask = ${args[0]}`
      if (this.unity && e.callee.name === '取形状') return `${target}.shape`
      if (this.unity && e.callee.name === '设形状') return `${target}.shape = ${args[0]}`
      if (this.unity && e.callee.name === '取障碍尺寸') return `${target}.size`
      if (this.unity && e.callee.name === '设障碍尺寸') return `${target}.size = ${args[0]}`
      if (this.unity && e.callee.name === '取雕刻') return `${target}.carving`
      if (this.unity && e.callee.name === '设雕刻') return `${target}.carving = ${args[0]}`
      if (this.unity && e.callee.name === '取仅静止雕刻') return `${target}.carveOnlyStationary`
      if (this.unity && e.callee.name === '设仅静止雕刻') return `${target}.carveOnlyStationary = ${args[0]}`
      if (this.unity && e.callee.name === '取雕刻移动阈值') return `${target}.carvingMoveThreshold`
      if (this.unity && e.callee.name === '设雕刻移动阈值') return `${target}.carvingMoveThreshold = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取雕刻时间') return `${target}.carvingTimeToStationary`
      if (this.unity && e.callee.name === '设雕刻时间') return `${target}.carvingTimeToStationary = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取高度') return `${target}.height`
      if (this.unity && e.callee.name === '设高度') return `${target}.height = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取半径') return `${target}.radius`
      if (this.unity && e.callee.name === '设半径') return `${target}.radius = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取中心') return `${target}.center`
      if (this.unity && e.callee.name === '设中心') return `${target}.center = ${args[0]}`
      if (this.unity && e.callee.name === '取重力缩放') return `${target}.gravityScale`
      if (this.unity && e.callee.name === '设重力缩放') return `${target}.gravityScale = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取强度') return `${target}.intensity`
      if (this.unity && e.callee.name === '设强度') return `${target}.intensity = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取范围') return `${target}.range`
      if (this.unity && e.callee.name === '设范围') return `${target}.range = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取灯光类型') return `${target}.type`
      if (this.unity && e.callee.name === '设灯光类型') return `${target}.type = ${args[0]}`
      if (this.unity && e.callee.name === '取阴影') return `${target}.shadows`
      if (this.unity && e.callee.name === '设阴影') return `${target}.shadows = ${args[0]}`
      if (this.unity && e.callee.name === '取阴影分辨率') return `${target}.shadowResolution`
      if (this.unity && e.callee.name === '设阴影分辨率') return `${target}.shadowResolution = ${args[0]}`
      if (this.unity && e.callee.name === '取阴影自定义分辨率') return `${target}.shadowCustomResolution`
      if (this.unity && e.callee.name === '设阴影自定义分辨率') return `${target}.shadowCustomResolution = ${args[0]}`
      if (this.unity && e.callee.name === '取渲染模式') return `${target}.renderMode`
      if (this.unity && e.callee.name === '设渲染模式') return `${target}.renderMode = ${args[0]}`
      if (this.unity && e.callee.name === '取光斑') return `${target}.flare`
      if (this.unity && e.callee.name === '设光斑') return `${target}.flare = ${args[0]}`
      if (this.unity && e.callee.name === '取光照遮罩') return `${target}.cullingMask`
      if (this.unity && e.callee.name === '设光照遮罩') return `${target}.cullingMask = ${args[0]}`
      if (this.unity && e.callee.name === '取阴影近平面') return `${target}.shadowNearPlane`
      if (this.unity && e.callee.name === '设阴影近平面') return `${target}.shadowNearPlane = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取投影纹理') return `${target}.cookie`
      if (this.unity && e.callee.name === '设投影纹理') return `${target}.cookie = ${args[0]}`
      if (this.unity && e.callee.name === '取聚光角') return `${target}.spotAngle`
      if (this.unity && e.callee.name === '设聚光角') return `${target}.spotAngle = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取内聚光角') return `${target}.innerSpotAngle`
      if (this.unity && e.callee.name === '设内聚光角') return `${target}.innerSpotAngle = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取阴影强度') return `${target}.shadowStrength`
      if (this.unity && e.callee.name === '设阴影强度') return `${target}.shadowStrength = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取阴影偏移') return `${target}.shadowBias`
      if (this.unity && e.callee.name === '设阴影偏移') return `${target}.shadowBias = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取阴影法线偏移') return `${target}.shadowNormalBias`
      if (this.unity && e.callee.name === '设阴影法线偏移') return `${target}.shadowNormalBias = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取阴影半径') return `${target}.shadowRadius`
      if (this.unity && e.callee.name === '设阴影半径') return `${target}.shadowRadius = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取阴影角度') return `${target}.shadowAngle`
      if (this.unity && e.callee.name === '设阴影角度') return `${target}.shadowAngle = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取间接光强度') return `${target}.bounceIntensity`
      if (this.unity && e.callee.name === '设间接光强度') return `${target}.bounceIntensity = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取使用色温') return `${target}.useColorTemperature`
      if (this.unity && e.callee.name === '设使用色温') return `${target}.useColorTemperature = ${args[0]}`
      if (this.unity && e.callee.name === '取色温') return `${target}.colorTemperature`
      if (this.unity && e.callee.name === '设色温') return `${target}.colorTemperature = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取启用') return `${target}.enabled`
      if (this.unity && e.callee.name === '设启用') return `${target}.enabled = ${args[0]}`
      if (this.unity && e.callee.name === '取是触发器') return `${target}.isTrigger`
      if (this.unity && e.callee.name === '设是触发器') return `${target}.isTrigger = ${args[0]}`
      if (this.unity && e.callee.name === '取物理材质') return `${target}.sharedMaterial`
      if (this.unity && e.callee.name === '设物理材质') return `${target}.sharedMaterial = ${args[0]}`
      if (this.unity && e.callee.name === '取物理材质实例') return `${target}.material`
      if (this.unity && e.callee.name === '设物理材质实例') return `${target}.material = ${args[0]}`
      if (this.unity && e.callee.name === '取动态摩擦') return `${target}.dynamicFriction`
      if (this.unity && e.callee.name === '设动态摩擦') return `${target}.dynamicFriction = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取静态摩擦') return `${target}.staticFriction`
      if (this.unity && e.callee.name === '设静态摩擦') return `${target}.staticFriction = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取弹力') return `${target}.bounciness`
      if (this.unity && e.callee.name === '设弹力') return `${target}.bounciness = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取摩擦组合') return `${target}.frictionCombine`
      if (this.unity && e.callee.name === '设摩擦组合') return `${target}.frictionCombine = ${args[0]}`
      if (this.unity && e.callee.name === '取弹力组合') return `${target}.bounceCombine`
      if (this.unity && e.callee.name === '设弹力组合') return `${target}.bounceCombine = ${args[0]}`
      if (this.unity && e.callee.name === '取透明度') return `${target}.alpha`
      if (this.unity && e.callee.name === '设透明度') return `${target}.alpha = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取阻挡射线') return `${target}.blocksRaycasts`
      if (this.unity && e.callee.name === '设阻挡射线') return `${target}.blocksRaycasts = ${args[0]}`
      if (this.unity && e.callee.name === '取忽略父级组') return `${target}.ignoreParentGroups`
      if (this.unity && e.callee.name === '设忽略父级组') return `${target}.ignoreParentGroups = ${args[0]}`
      if (this.unity && e.callee.name === '取盒子2D尺寸') return `${target}.size`
      if (this.unity && e.callee.name === '设盒子2D尺寸') return `${target}.size = ${args[0]}`
      if (this.unity && e.callee.name === '取盒子2D偏移') return `${target}.offset`
      if (this.unity && e.callee.name === '设盒子2D偏移') return `${target}.offset = ${args[0]}`
      if (this.unity && e.callee.name === '取圆2D半径') return `${target}.radius`
      if (this.unity && e.callee.name === '设圆2D半径') return `${target}.radius = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取圆2D偏移') return `${target}.offset`
      if (this.unity && e.callee.name === '设圆2D偏移') return `${target}.offset = ${args[0]}`
      if (this.unity && e.callee.name === '取边缘半径') return `${target}.edgeRadius`
      if (this.unity && e.callee.name === '设边缘半径') return `${target}.edgeRadius = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取点数量') return `${target}.pointCount`
      if (this.unity && e.callee.name === '取边点') return `Unity运行时.取边点(${target})`
      if (this.unity && e.callee.name === '设边点') return `Unity运行时.设边点(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '取边点索引') return `Unity运行时.取边点索引(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '设边点索引') return `Unity运行时.设边点索引(${target}, ${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '取多边形点') return `Unity运行时.取多边形点(${target}, ${args[0]})`
      if (this.unity && e.callee.name === '设多边形点') return `Unity运行时.设多边形点(${target}, ${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '取胶囊尺寸') return `${target}.size`
      if (this.unity && e.callee.name === '设胶囊尺寸') return `${target}.size = ${args[0]}`
      if (this.unity && e.callee.name === '取胶囊方向') return `${target}.direction`
      if (this.unity && e.callee.name === '设胶囊方向') return `${target}.direction = ${args[0]}`
      if (this.unity && e.callee.name === '取路径数') return `${target}.pathCount`
      if (this.unity && e.callee.name === '取总点数') return `${target}.GetTotalPointCount()`
      if (this.unity && e.callee.name === '取几何类型') return `${target}.geometryType`
      if (this.unity && e.callee.name === '设几何类型') return `${target}.geometryType = ${args[0]}`
      if (this.unity && e.callee.name === '取生成类型') return `${target}.generationType`
      if (this.unity && e.callee.name === '设生成类型') return `${target}.generationType = ${args[0]}`
      if (this.unity && e.callee.name === '取偏移距离') return `${target}.offsetDistance`
      if (this.unity && e.callee.name === '设偏移距离') return `${target}.offsetDistance = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取复合路径数') return `${target}.pathCount`
      if (this.unity && e.callee.name === '生成几何') return `${target}.GenerateGeometry()`
      if (this.unity && e.callee.name === '取球半径') return `${target}.radius`
      if (this.unity && e.callee.name === '设球半径') return `${target}.radius = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取球中心') return `${target}.center`
      if (this.unity && e.callee.name === '设球中心') return `${target}.center = ${args[0]}`
      if (this.unity && e.callee.name === '取胶囊半径') return `${target}.radius`
      if (this.unity && e.callee.name === '设胶囊半径') return `${target}.radius = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取胶囊高度') return `${target}.height`
      if (this.unity && e.callee.name === '设胶囊高度') return `${target}.height = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取胶囊中心') return `${target}.center`
      if (this.unity && e.callee.name === '设胶囊中心') return `${target}.center = ${args[0]}`
      if (this.unity && e.callee.name === '取轮半径') return `${target}.radius`
      if (this.unity && e.callee.name === '设轮半径') return `${target}.radius = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取悬挂距离') return `${target}.suspensionDistance`
      if (this.unity && e.callee.name === '设悬挂距离') return `${target}.suspensionDistance = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取轮质量') return `${target}.mass`
      if (this.unity && e.callee.name === '设轮质量') return `${target}.mass = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取马达扭矩') return `${target}.motorTorque`
      if (this.unity && e.callee.name === '设马达扭矩') return `${target}.motorTorque = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取刹车扭矩') return `${target}.brakeTorque`
      if (this.unity && e.callee.name === '设刹车扭矩') return `${target}.brakeTorque = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取转向角') return `${target}.steerAngle`
      if (this.unity && e.callee.name === '设转向角') return `${target}.steerAngle = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取转速') return `${target}.rpm`
      if (this.unity && e.callee.name === '取接地') return `${target}.isGrounded`
      if (this.unity && e.callee.name === '取悬挂弹簧') return `Unity运行时.取轮悬挂弹簧(${target})`
      if (this.unity && e.callee.name === '设悬挂弹簧') return `Unity运行时.设轮悬挂弹簧(${target}, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取悬挂阻尼') return `Unity运行时.取轮悬挂阻尼(${target})`
      if (this.unity && e.callee.name === '设悬挂阻尼') return `Unity运行时.设轮悬挂阻尼(${target}, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取悬挂目标位置') return `Unity运行时.取轮悬挂目标位置(${target})`
      if (this.unity && e.callee.name === '设悬挂目标位置') return `Unity运行时.设轮悬挂目标位置(${target}, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取前进摩擦刚度') return `Unity运行时.取轮前进摩擦刚度(${target})`
      if (this.unity && e.callee.name === '设前进摩擦刚度') return `Unity运行时.设轮前进摩擦刚度(${target}, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取侧向摩擦刚度') return `Unity运行时.取轮侧向摩擦刚度(${target})`
      if (this.unity && e.callee.name === '设侧向摩擦刚度') return `Unity运行时.设轮侧向摩擦刚度(${target}, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取车轮阻尼率') return `${target}.wheelDampingRate`
      if (this.unity && e.callee.name === '设车轮阻尼率') return `${target}.wheelDampingRate = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取力应用点距离') return `${target}.forceAppPointDistance`
      if (this.unity && e.callee.name === '设力应用点距离') return `${target}.forceAppPointDistance = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取车轮中心') return `${target}.center`
      if (this.unity && e.callee.name === '设车轮中心') return `${target}.center = ${args[0]}`
      if (this.unity && e.callee.name === '取车轮世界位置') return `Unity运行时.取车轮世界位置(${target})`
      if (this.unity && e.callee.name === '取车轮世界旋转') return `Unity运行时.取车轮世界旋转(${target})`
      if (this.unity && e.callee.name === '取连接刚体') return `${target}.connectedBody`
      if (this.unity && e.callee.name === '设连接刚体') return `${target}.connectedBody = ${args[0]}`
      if (this.unity && e.callee.name === '取锚点') return `${target}.anchor`
      if (this.unity && e.callee.name === '设锚点') return `${target}.anchor = ${args[0]}`
      if (this.unity && e.callee.name === '取连接锚点') return `${target}.connectedAnchor`
      if (this.unity && e.callee.name === '设连接锚点') return `${target}.connectedAnchor = ${args[0]}`
      if (this.unity && e.callee.name === '取轴') return `${target}.axis`
      if (this.unity && e.callee.name === '设轴') return `${target}.axis = ${args[0]}`
      if (this.unity && e.callee.name === '取自动配置连接') return `${target}.autoConfigureConnectedAnchor`
      if (this.unity && e.callee.name === '设自动配置连接') return `${target}.autoConfigureConnectedAnchor = ${args[0]}`
      if (this.unity && e.callee.name === '取启用预处理') return `${target}.enablePreprocessing`
      if (this.unity && e.callee.name === '设启用预处理') return `${target}.enablePreprocessing = ${args[0]}`
      if (this.unity && e.callee.name === '取使用马达') return `${target}.useMotor`
      if (this.unity && e.callee.name === '设使用马达') return `${target}.useMotor = ${args[0]}`
      if (this.unity && e.callee.name === '取马达力') return `${target}.motor.force`
      if (this.unity && e.callee.name === '设马达力') return `${target}.motor.force = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取马达速度') return `${target}.motor.targetVelocity`
      if (this.unity && e.callee.name === '设马达速度') return `${target}.motor.targetVelocity = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取使用弹簧') return `${target}.useSpring`
      if (this.unity && e.callee.name === '设使用弹簧') return `${target}.useSpring = ${args[0]}`
      if (this.unity && e.callee.name === '取弹簧力') return `${target}.spring.spring`
      if (this.unity && e.callee.name === '设弹簧力') return `${target}.spring.spring = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取弹簧阻尼') return `${target}.spring.damper`
      if (this.unity && e.callee.name === '设弹簧阻尼') return `${target}.spring.damper = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取使用限制') return `${target}.useLimits`
      if (this.unity && e.callee.name === '设使用限制') return `${target}.useLimits = ${args[0]}`
      if (this.unity && e.callee.name === '取最小角度') return `${target}.limits.min`
      if (this.unity && e.callee.name === '设最小角度') return `${target}.limits.min = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取最大角度') return `${target}.limits.max`
      if (this.unity && e.callee.name === '设最大角度') return `${target}.limits.max = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取弹簧') return `${target}.spring`
      if (this.unity && e.callee.name === '设弹簧') return `${target}.spring = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取阻尼') return `${target}.damper`
      if (this.unity && e.callee.name === '设阻尼') return `${target}.damper = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取最小距离') return `${target}.minDistance`
      if (this.unity && e.callee.name === '设最小距离') return `${target}.minDistance = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取最大距离') return `${target}.maxDistance`
      if (this.unity && e.callee.name === '设最大距离') return `${target}.maxDistance = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取容差') return `${target}.tolerance`
      if (this.unity && e.callee.name === '设容差') return `${target}.tolerance = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取断裂力') return `${target}.breakForce`
      if (this.unity && e.callee.name === '设断裂力') return `${target}.breakForce = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取断裂扭矩') return `${target}.breakTorque`
      if (this.unity && e.callee.name === '设断裂扭矩') return `${target}.breakTorque = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取质量比例') return `${target}.massScale`
      if (this.unity && e.callee.name === '设质量比例') return `${target}.massScale = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取连接质量比例') return `${target}.connectedMassScale`
      if (this.unity && e.callee.name === '设连接质量比例') return `${target}.connectedMassScale = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取摆动轴') return `${target}.swingAxis`
      if (this.unity && e.callee.name === '设摆动轴') return `${target}.swingAxis = ${args[0]}`
      if (this.unity && e.callee.name === '取低扭曲限制') return `Unity运行时.取角色关节限制(${target}, 0)`
      if (this.unity && e.callee.name === '设低扭曲限制') return `Unity运行时.设角色关节限制(${target}, 0, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取高扭曲限制') return `Unity运行时.取角色关节限制(${target}, 1)`
      if (this.unity && e.callee.name === '设高扭曲限制') return `Unity运行时.设角色关节限制(${target}, 1, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取摆动1限制') return `Unity运行时.取角色关节限制(${target}, 2)`
      if (this.unity && e.callee.name === '设摆动1限制') return `Unity运行时.设角色关节限制(${target}, 2, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取摆动2限制') return `Unity运行时.取角色关节限制(${target}, 3)`
      if (this.unity && e.callee.name === '设摆动2限制') return `Unity运行时.设角色关节限制(${target}, 3, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取启用投影') return `${target}.enableProjection`
      if (this.unity && e.callee.name === '设启用投影') return `${target}.enableProjection = ${args[0]}`
      if (this.unity && e.callee.name === '取投影距离') return `${target}.projectionDistance`
      if (this.unity && e.callee.name === '设投影距离') return `${target}.projectionDistance = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取投影角度') return `${target}.projectionAngle`
      if (this.unity && e.callee.name === '设投影角度') return `${target}.projectionAngle = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取X运动') return `${target}.xMotion`
      if (this.unity && e.callee.name === '设X运动') return `${target}.xMotion = ${args[0]}`
      if (this.unity && e.callee.name === '取Y运动') return `${target}.yMotion`
      if (this.unity && e.callee.name === '设Y运动') return `${target}.yMotion = ${args[0]}`
      if (this.unity && e.callee.name === '取Z运动') return `${target}.zMotion`
      if (this.unity && e.callee.name === '设Z运动') return `${target}.zMotion = ${args[0]}`
      if (this.unity && e.callee.name === '取角X运动') return `${target}.angularXMotion`
      if (this.unity && e.callee.name === '设角X运动') return `${target}.angularXMotion = ${args[0]}`
      if (this.unity && e.callee.name === '取角Y运动') return `${target}.angularYMotion`
      if (this.unity && e.callee.name === '设角Y运动') return `${target}.angularYMotion = ${args[0]}`
      if (this.unity && e.callee.name === '取角Z运动') return `${target}.angularZMotion`
      if (this.unity && e.callee.name === '设角Z运动') return `${target}.angularZMotion = ${args[0]}`
      if (this.unity && e.callee.name === '取线性限制') return `Unity运行时.取可配置关节限制(${target}, 0)`
      if (this.unity && e.callee.name === '设线性限制') return `Unity运行时.设可配置关节限制(${target}, 0, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取角X下限') return `Unity运行时.取可配置关节限制(${target}, 1)`
      if (this.unity && e.callee.name === '设角X下限') return `Unity运行时.设可配置关节限制(${target}, 1, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取角X上限') return `Unity运行时.取可配置关节限制(${target}, 2)`
      if (this.unity && e.callee.name === '设角X上限') return `Unity运行时.设可配置关节限制(${target}, 2, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取角Y限制') return `Unity运行时.取可配置关节限制(${target}, 3)`
      if (this.unity && e.callee.name === '设角Y限制') return `Unity运行时.设可配置关节限制(${target}, 3, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取角Z限制') return `Unity运行时.取可配置关节限制(${target}, 4)`
      if (this.unity && e.callee.name === '设角Z限制') return `Unity运行时.设可配置关节限制(${target}, 4, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取目标位置') return `${target}.targetPosition`
      if (this.unity && e.callee.name === '设目标位置') return `${target}.targetPosition = ${args[0]}`
      if (this.unity && e.callee.name === '取目标旋转') return `${target}.targetRotation`
      if (this.unity && e.callee.name === '设目标旋转') return `${target}.targetRotation = ${args[0]}`
      if (this.unity && e.callee.name === '取次要轴') return `${target}.secondaryAxis`
      if (this.unity && e.callee.name === '设次要轴') return `${target}.secondaryAxis = ${args[0]}`
      if (this.unity && e.callee.name === '取在世界空间配置') return `${target}.configuredInWorldSpace`
      if (this.unity && e.callee.name === '设在世界空间配置') return `${target}.configuredInWorldSpace = ${args[0]}`
      if (this.unity && e.callee.name === '取交换刚体') return `${target}.swapBodies`
      if (this.unity && e.callee.name === '设交换刚体') return `${target}.swapBodies = ${args[0]}`
      if (this.unity && e.callee.name === '取角X驱动') return `Unity运行时.取可配置关节驱动(${target}, 0)`
      if (this.unity && e.callee.name === '设角X驱动') return `Unity运行时.设可配置关节驱动(${target}, 0, ${args[0]})`
      if (this.unity && e.callee.name === '取角YZ驱动') return `Unity运行时.取可配置关节驱动(${target}, 1)`
      if (this.unity && e.callee.name === '设角YZ驱动') return `Unity运行时.设可配置关节驱动(${target}, 1, ${args[0]})`
      if (this.unity && e.callee.name === '取球面驱动') return `Unity运行时.取可配置关节驱动(${target}, 2)`
      if (this.unity && e.callee.name === '设球面驱动') return `Unity运行时.设可配置关节驱动(${target}, 2, ${args[0]})`
      if (this.unity && e.callee.name === '取旋转驱动模式') return `${target}.rotationDriveMode`
      if (this.unity && e.callee.name === '设旋转驱动模式') return `${target}.rotationDriveMode = ${args[0]}`
      if (this.unity && e.callee.name === '取连接刚体2D') return `${target}.connectedBody`
      if (this.unity && e.callee.name === '设连接刚体2D') return `${target}.connectedBody = ${args[0]}`
      if (this.unity && e.callee.name === '取连接锚点2D') return `${target}.connectedAnchor`
      if (this.unity && e.callee.name === '设连接锚点2D') return `${target}.connectedAnchor = ${args[0]}`
      if (this.unity && e.callee.name === '取启用碰撞') return `${target}.enableCollision`
      if (this.unity && e.callee.name === '设启用碰撞') return `${target}.enableCollision = ${args[0]}`
      if (this.unity && e.callee.name === '取关节距离') return `${target}.distance`
      if (this.unity && e.callee.name === '设关节距离') return `${target}.distance = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取仅最大距离') return `${target}.maxDistanceOnly`
      if (this.unity && e.callee.name === '设仅最大距离') return `${target}.maxDistanceOnly = ${args[0]}`
      if (this.unity && e.callee.name === '取弹簧频率') return `${target}.frequency`
      if (this.unity && e.callee.name === '设弹簧频率') return `${target}.frequency = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取弹簧阻尼比') return `${target}.dampingRatio`
      if (this.unity && e.callee.name === '设弹簧阻尼比') return `${target}.dampingRatio = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取自动配置距离') return `${target}.autoConfigureDistance`
      if (this.unity && e.callee.name === '设自动配置距离') return `${target}.autoConfigureDistance = ${args[0]}`
      if (this.unity && e.callee.name === '取使用限制2D') return `${target}.useLimits`
      if (this.unity && e.callee.name === '设使用限制2D') return `${target}.useLimits = ${args[0]}`
      if (this.unity && e.callee.name === '取限制2D最小') return `Unity运行时.取关节限制2D(${target}, 0)`
      if (this.unity && e.callee.name === '设限制2D最小') return `Unity运行时.设关节限制2D(${target}, 0, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取限制2D最大') return `Unity运行时.取关节限制2D(${target}, 1)`
      if (this.unity && e.callee.name === '设限制2D最大') return `Unity运行时.设关节限制2D(${target}, 1, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取使用马达2D') return `${target}.useMotor`
      if (this.unity && e.callee.name === '设使用马达2D') return `${target}.useMotor = ${args[0]}`
      if (this.unity && e.callee.name === '取马达2D速度') return `Unity运行时.取关节马达2D(${target}, 0)`
      if (this.unity && e.callee.name === '设马达2D速度') return `Unity运行时.设关节马达2D(${target}, 0, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取马达2D最大扭矩') return `Unity运行时.取关节马达2D(${target}, 1)`
      if (this.unity && e.callee.name === '设马达2D最大扭矩') return `Unity运行时.设关节马达2D(${target}, 1, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取关节角度2D') return `${target}.jointAngle`
      if (this.unity && e.callee.name === '取关节平移2D') return `${target}.jointTranslation`
      if (this.unity && e.callee.name === '取关节速度2D') return `${target}.jointSpeed`
      if (this.unity && e.callee.name === '取参考角度2D') return `${target}.referenceAngle`
      if (this.unity && e.callee.name === '设参考角度2D') return `${target}.referenceAngle = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取使用弹簧2D') return `${target}.useSpring`
      if (this.unity && e.callee.name === '设使用弹簧2D') return `${target}.useSpring = ${args[0]}`
      if (this.unity && e.callee.name === '取角度2D') return `${target}.angle`
      if (this.unity && e.callee.name === '设角度2D') return `${target}.angle = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取自动配置角度2D') return `${target}.autoConfigureAngle`
      if (this.unity && e.callee.name === '设自动配置角度2D') return `${target}.autoConfigureAngle = ${args[0]}`
      if (this.unity && e.callee.name === '取马达扭矩2D') return `${target}.GetMotorTorque((float)(${args[0]}))`
      if (this.unity && e.callee.name === '取悬挂2D阻尼') return `Unity运行时.取车轮悬挂2D(${target}, 0)`
      if (this.unity && e.callee.name === '设悬挂2D阻尼') return `Unity运行时.设车轮悬挂2D(${target}, 0, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取悬挂2D频率') return `Unity运行时.取车轮悬挂2D(${target}, 1)`
      if (this.unity && e.callee.name === '设悬挂2D频率') return `Unity运行时.设车轮悬挂2D(${target}, 1, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取悬挂2D角度') return `Unity运行时.取车轮悬挂2D(${target}, 2)`
      if (this.unity && e.callee.name === '设悬挂2D角度') return `Unity运行时.设车轮悬挂2D(${target}, 2, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取固定阻尼2D') return `Unity运行时.取固定关节2D(${target}, 0)`
      if (this.unity && e.callee.name === '设固定阻尼2D') return `Unity运行时.设固定关节2D(${target}, 0, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取固定频率2D') return `Unity运行时.取固定关节2D(${target}, 1)`
      if (this.unity && e.callee.name === '设固定频率2D') return `Unity运行时.设固定关节2D(${target}, 1, (float)(${args[0]}))`
      if (this.unity && e.callee.name === '取盒子尺寸') return `${target}.size`
      if (this.unity && e.callee.name === '设盒子尺寸') return `${target}.size = ${args[0]}`
      if (this.unity && e.callee.name === '取盒子中心') return `${target}.center`
      if (this.unity && e.callee.name === '设盒子中心') return `${target}.center = ${args[0]}`
      if (this.unity && e.callee.name === '取尺寸') return `${target}.sizeDelta`
      if (this.unity && e.callee.name === '设尺寸') return `${target}.sizeDelta = ${args[0]}`
      if (this.unity && e.callee.name === '取锚定位置') return `${target}.anchoredPosition`
      if (this.unity && e.callee.name === '设锚定位置') return `${target}.anchoredPosition = ${args[0]}`
      if (this.unity && e.callee.name === '取锚点最小') return `${target}.anchorMin`
      if (this.unity && e.callee.name === '设锚点最小') return `${target}.anchorMin = ${args[0]}`
      if (this.unity && e.callee.name === '取锚点最大') return `${target}.anchorMax`
      if (this.unity && e.callee.name === '设锚点最大') return `${target}.anchorMax = ${args[0]}`
      if (this.unity && e.callee.name === '取轴心') return `${target}.pivot`
      if (this.unity && e.callee.name === '设轴心') return `${target}.pivot = ${args[0]}`
      if (this.unity && e.callee.name === '取偏移最小') return `${target}.offsetMin`
      if (this.unity && e.callee.name === '设偏移最小') return `${target}.offsetMin = ${args[0]}`
      if (this.unity && e.callee.name === '取偏移最大') return `${target}.offsetMax`
      if (this.unity && e.callee.name === '设偏移最大') return `${target}.offsetMax = ${args[0]}`
      if (this.unity && e.callee.name === '设锚定位置') return `${target}.anchoredPosition = ${args[0]}`
      if (this.unity && e.callee.name === '取可见') return `${target}.isVisible`
      if (this.unity && e.callee.name === '取动态遮挡') return `${target}.allowOcclusionWhenDynamic`
      if (this.unity && e.callee.name === '设动态遮挡') return `${target}.allowOcclusionWhenDynamic = ${args[0]}`
      if (this.unity && e.callee.name === '取排序层') return `${target}.sortingOrder`
      if (this.unity && e.callee.name === '设排序层') return `${target}.sortingOrder = ${args[0]}`
      if (this.unity && e.callee.name === '取排序层名称') return `${target}.sortingLayerName`
      if (this.unity && e.callee.name === '设排序层名称') return `${target}.sortingLayerName = ${args[0]}`
      if (this.unity && e.callee.name === '取排序层ID') return `${target}.sortingLayerID`
      if (this.unity && e.callee.name === '设排序层ID') return `${target}.sortingLayerID = ${args[0]}`
      if (this.unity && e.callee.name === '取遮罩交互') return `${target}.maskInteraction`
      if (this.unity && e.callee.name === '设遮罩交互') return `${target}.maskInteraction = ${args[0]}`
      if (this.unity && e.callee.name === '取覆盖排序') return `${target}.overrideSorting`
      if (this.unity && e.callee.name === '设覆盖排序') return `${target}.overrideSorting = ${args[0]}`
      if (this.unity && e.callee.name === '取根画布') return `${target}.rootCanvas`
      if (this.unity && e.callee.name === '取像素完美') return `${target}.pixelPerfect`
      if (this.unity && e.callee.name === '设像素完美') return `${target}.pixelPerfect = ${args[0]}`
      if (this.unity && e.callee.name === '取渲染模式') return `${target}.renderMode`
      if (this.unity && e.callee.name === '设渲染模式') return `${target}.renderMode = ${args[0]}`
      if (this.unity && e.callee.name === '取世界相机') return `${target}.worldCamera`
      if (this.unity && e.callee.name === '设世界相机') return `${target}.worldCamera = ${args[0]}`
      if (this.unity && e.callee.name === '取平面距离') return `${target}.planeDistance`
      if (this.unity && e.callee.name === '取画布目标显示') return `${target}.targetDisplay`
      if (this.unity && e.callee.name === '设平面距离') return `${target}.planeDistance = (float)(${args[0]})`
      if (this.unity && e.callee.name === '设画布目标显示') return `${target}.targetDisplay = ${args[0]}`
      if (this.unity && e.callee.name === '取忽略反转图形') return `${target}.ignoreReversedGraphics`
      if (this.unity && e.callee.name === '取阻挡遮罩') return `${target}.blockingMask`
      if (this.unity && e.callee.name === '设忽略反转图形') return `${target}.ignoreReversedGraphics = ${args[0]}`
      if (this.unity && e.callee.name === '设阻挡遮罩') return `${target}.blockingMask = ${args[0]}`
      if (this.unity && e.callee.name === '取阻挡对象') return `${target}.blockingObjects`
      if (this.unity && e.callee.name === '设阻挡对象') return `${target}.blockingObjects = ${args[0]}`
      if (this.unity && e.callee.name === '取缩放模式') return `${target}.uiScaleMode`
      if (this.unity && e.callee.name === '设缩放模式') return `${target}.uiScaleMode = ${args[0]}`
      if (this.unity && e.callee.name === '取缩放因子') return `${target}.scaleFactor`
      if (this.unity && e.callee.name === '设缩放因子') return `${target}.scaleFactor = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取参考分辨率') return `${target}.referenceResolution`
      if (this.unity && e.callee.name === '设参考分辨率') return `${target}.referenceResolution = ${args[0]}`
      if (this.unity && e.callee.name === '取屏幕匹配模式') return `${target}.screenMatchMode`
      if (this.unity && e.callee.name === '设屏幕匹配模式') return `${target}.screenMatchMode = ${args[0]}`
      if (this.unity && e.callee.name === '取匹配宽高比') return `${target}.matchWidthOrHeight`
      if (this.unity && e.callee.name === '设匹配宽高比') return `${target}.matchWidthOrHeight = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取参考像素每单位') return `${target}.referencePixelsPerUnit`
      if (this.unity && e.callee.name === '取动态像素每单位') return `${target}.dynamicPixelsPerUnit`
      if (this.unity && e.callee.name === '设参考像素每单位') return `${target}.referencePixelsPerUnit = (float)(${args[0]})`
      if (this.unity && e.callee.name === '设动态像素每单位') return `${target}.dynamicPixelsPerUnit = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取最小宽度') return `${target}.minWidth`
      if (this.unity && e.callee.name === '设最小宽度') return `${target}.minWidth = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取最小高度') return `${target}.minHeight`
      if (this.unity && e.callee.name === '设最小高度') return `${target}.minHeight = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取首选宽度') return `${target}.preferredWidth`
      if (this.unity && e.callee.name === '设首选宽度') return `${target}.preferredWidth = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取首选高度') return `${target}.preferredHeight`
      if (this.unity && e.callee.name === '设首选高度') return `${target}.preferredHeight = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取灵活宽度') return `${target}.flexibleWidth`
      if (this.unity && e.callee.name === '设灵活宽度') return `${target}.flexibleWidth = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取灵活高度') return `${target}.flexibleHeight`
      if (this.unity && e.callee.name === '设灵活高度') return `${target}.flexibleHeight = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取忽略布局') return `${target}.ignoreLayout`
      if (this.unity && e.callee.name === '设忽略布局') return `${target}.ignoreLayout = ${args[0]}`
      if (this.unity && e.callee.name === '取起始角') return `${target}.startCorner`
      if (this.unity && e.callee.name === '设起始角') return `${target}.startCorner = ${args[0]}`
      if (this.unity && e.callee.name === '取起始轴') return `${target}.startAxis`
      if (this.unity && e.callee.name === '设起始轴') return `${target}.startAxis = ${args[0]}`
      if (this.unity && e.callee.name === '取单元格大小') return `${target}.cellSize`
      if (this.unity && e.callee.name === '设单元格大小') return `${target}.cellSize = ${args[0]}`
      if (this.unity && e.callee.name === '取单元格间距') return `${target}.cellGap`
      if (this.unity && e.callee.name === '设单元格间距') return `${target}.cellGap = ${args[0]}`
      if (this.unity && e.callee.name === '取单元格布局') return `${target}.cellLayout`
      if (this.unity && e.callee.name === '设单元格布局') return `${target}.cellLayout = ${args[0]}`
      if (this.unity && e.callee.name === '取单元格透视') return `${target}.cellSwizzle`
      if (this.unity && e.callee.name === '设单元格透视') return `${target}.cellSwizzle = ${args[0]}`
      if (this.unity && e.callee.name === '世界转单元格') return `${target}.WorldToCell(${args[0]})`
      if (this.unity && e.callee.name === '单元格转世界') return `${target}.CellToWorld(${args[0]})`
      if (this.unity && e.callee.name === '取单元格中心世界') return `${target}.GetCellCenterWorld(${args[0]})`
      if (this.unity && e.callee.name === '取瓦片') return `${target}.GetTile(${args[0]})`
      if (this.unity && e.callee.name === '设瓦片') return `${target}.SetTile(${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '取瓦片颜色') return `${target}.GetColor(${args[0]})`
      if (this.unity && e.callee.name === '设瓦片颜色') return `${target}.SetColor(${args[0]}, ${args[1]})`
      if (this.unity && e.callee.name === '清除所有瓦片') return `${target}.ClearAllTiles()`
      if (this.unity && e.callee.name === '刷新所有瓦片') return `${target}.RefreshAllTiles()`
      if (this.unity && e.callee.name === '刷新瓦片') return `${target}.RefreshTile(${args[0]})`
      if (this.unity && e.callee.name === '压缩瓦片边界') return `${target}.CompressBounds()`
      if (this.unity && e.callee.name === '取瓦片锚点') return `${target}.tileAnchor`
      if (this.unity && e.callee.name === '设瓦片锚点') return `${target}.tileAnchor = ${args[0]}`
      if (this.unity && e.callee.name === '取瓦片方向') return `${target}.orientation`
      if (this.unity && e.callee.name === '设瓦片方向') return `${target}.orientation = ${args[0]}`
      if (this.unity && e.callee.name === '取瓦片渲染模式') return `${target}.mode`
      if (this.unity && e.callee.name === '设瓦片渲染模式') return `${target}.mode = ${args[0]}`
      if (this.unity && e.callee.name === '取使用Delaunay网格') return `${target}.useDelaunayMesh`
      if (this.unity && e.callee.name === '设使用Delaunay网格') return `${target}.useDelaunayMesh = ${args[0]}`
      if (this.unity && e.callee.name === '取最大瓦片变化数') return `${target}.maximumTileChangeCount`
      if (this.unity && e.callee.name === '设最大瓦片变化数') return `${target}.maximumTileChangeCount = (uint)(${args[0]})`
      if (this.unity && e.callee.name === '取挤出因子') return `${target}.extrusionFactor`
      if (this.unity && e.callee.name === '设挤出因子') return `${target}.extrusionFactor = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取间距') return `${target}.spacing`
      if (this.unity && e.callee.name === '设间距') return `${target}.spacing = ${args[0]}`
      if (this.unity && e.callee.name === '取网格约束') return `${target}.constraint`
      if (this.unity && e.callee.name === '设网格约束') return `${target}.constraint = ${args[0]}`
      if (this.unity && e.callee.name === '取约束列数') return `${target}.constraintCount`
      if (this.unity && e.callee.name === '设约束列数') return `${target}.constraintCount = ${args[0]}`
      if (this.unity && e.callee.name === '取子间距') return `${target}.spacing`
      if (this.unity && e.callee.name === '设子间距') return `${target}.spacing = (float)(${args[0]})`
      if (this.unity && e.callee.name === '取子对齐') return `${target}.childAlignment`
      if (this.unity && e.callee.name === '设子对齐') return `${target}.childAlignment = ${args[0]}`
      if (this.unity && e.callee.name === '取控制子宽') return `${target}.childControlWidth`
      if (this.unity && e.callee.name === '设控制子宽') return `${target}.childControlWidth = ${args[0]}`
      if (this.unity && e.callee.name === '取控制子高') return `${target}.childControlHeight`
      if (this.unity && e.callee.name === '设控制子高') return `${target}.childControlHeight = ${args[0]}`
      if (this.unity && e.callee.name === '取扩展子宽') return `${target}.childForceExpandWidth`
      if (this.unity && e.callee.name === '设扩展子宽') return `${target}.childForceExpandWidth = ${args[0]}`
      if (this.unity && e.callee.name === '取扩展子高') return `${target}.childForceExpandHeight`
      if (this.unity && e.callee.name === '设扩展子高') return `${target}.childForceExpandHeight = ${args[0]}`
      if (this.unity && e.callee.name === '取水平适配') return `${target}.horizontalFit`
      if (this.unity && e.callee.name === '设水平适配') return `${target}.horizontalFit = ${args[0]}`
      if (this.unity && e.callee.name === '取垂直适配') return `${target}.verticalFit`
      if (this.unity && e.callee.name === '设垂直适配') return `${target}.verticalFit = ${args[0]}`
      return this.emitMemberCall(e.callee, target, args, typedArgs)
    }
    return `${this.expr(e.callee)}(${args.join(', ')})`
  }

  private emitMemberCall(callee: Extract<Expr, { kind: 'member' }>, target: string, args: string[],
    typedArgs: (types: TypeRef[]) => string[]): string {
    let owner = this.exprType(callee.target)
    if (owner === undefined && callee.target.kind === 'name' && this.typeKind.has(callee.target.name)) {
      owner = callee.target.name
    }
    const signatures = owner === undefined ? undefined : this.methodParams.get(owner)?.get(callee.name)
    const signature = signatures?.find((parameters) => parameters.length === args.length)
    if (signature !== undefined) args = typedArgs(signature)
    const name = callee.csayMethod ? callee.name : this.memberName(callee.name)
    const raw = `${target}${callee.nullSafe === true ? '?.' : '.'}${name}(${args.join(', ')})`
    return callee.nullSafe === true ? this.nullSafe(raw, callee.name) : raw
  }

  private builtin(name: string, args: string[], argExprs?: Expr[], rendered?: string[]): string | null {
    if (ERRORS[name] !== undefined) return `new ${ERRORS[name]}(${args.join(', ')})`
    switch (name) {
      case '打印':
        if (this.unity) return args.length === 0 ? 'UnityEngine.Debug.Log("")' : `UnityEngine.Debug.Log(Csay运行时.显示(${args[0]}))`
        return args.length === 0 ? 'Console.WriteLine()' : `Console.WriteLine(Csay运行时.显示(${args[0]}))`

      case '断言':
        return `Csay运行时.断言(${args.join(', ')})`
      case '询问':
        return `Csay运行时.询问(${args[0]})`
      case '格式化':
        return `Csay运行时.格式化(${args[0]}, ${args[1]})`
      case '文本长度':
        return `Csay运行时.长度(${args[0]})`
      case '转文本':
        return `Csay运行时.显示(${args[0]})`
      case '转大写':
        return `Csay运行时.转大写文本(${args[0]})`
      case '转小写':
        return `Csay运行时.转小写文本(${args[0]})`
      case '去除空白':
        return `Csay运行时.去除空白文本(${args[0]})`
      case '重复文本':
        return `Csay运行时.重复文本(${args[0]}, ${args[1]})`
      case '填充文本':
        return `Csay运行时.填充文本(${args[0]}, ${args[1]}, ${args[2]})`
      case '查找文本':
        return `Csay运行时.查找文本(${args[0]}, ${args[1]})`
      case '格式化浮点':
        return `((double)(${args[0]})).ToString("F" + ${args[1]}, System.Globalization.CultureInfo.InvariantCulture)`
      case '连接文本':
        return `string.Join(${args[1]}, ${args[0]})`
      case '移出区域':
        return args[0]
      case '转整数':
        return `int.Parse(${args[0]}, System.Globalization.CultureInfo.InvariantCulture)`
      case '转长小数':
        return `double.Parse(${args[0]}, System.Globalization.CultureInfo.InvariantCulture)`
      case '转浮点数':
        return `float.Parse(${args[0]}, System.Globalization.CultureInfo.InvariantCulture)`
      case '字符':
        return `char.ConvertFromUtf32((int)(${args[0]}))`
      case '绝对值':
        if (argExprs && argExprs[0] && this.exprType(argExprs[0]) === 'Csay十进制') return `Csay十进制.绝对值(${args[0]})`
        return `Math.Abs(${args[0]})`
      case '开方':
        return `Math.Sqrt(${args[0]})`
      case '幂':
        return `Math.Pow(${args[0]}, ${args[1]})`
      case '指数':
        return `Math.Exp(${args[0]})`
      case '自然对数':
        return `Math.Log(${args[0]})`
      case '常用对数':
        return `Math.Log10(${args[0]})`
      case '正弦':
        return `Math.Sin(${args[0]})`
      case '余弦':
        return `Math.Cos(${args[0]})`
      case '正切':
        return `Math.Tan(${args[0]})`
      case '反正弦':
        return `Math.Asin(${args[0]})`
      case '反余弦':
        return `Math.Acos(${args[0]})`
      case '反正切':
        return `Math.Atan(${args[0]})`
      case '反正切2':
        return `Math.Atan2(${args[0]}, ${args[1]})`
      case '向下取整':
        if (this.exprType(argExprs?.[0]) === 'Csay十进制') return `Csay十进制.向下取整(${args[0]})`
        return `Math.Floor(${args[0]})`
      case '向上取整':
        if (this.exprType(argExprs?.[0]) === 'Csay十进制') return `Csay十进制.向上取整(${args[0]})`
        return `Math.Ceiling(${args[0]})`
      case '截断':
        if (this.exprType(argExprs?.[0]) === 'Csay十进制') return `Csay十进制.截断(${args[0]})`
        return `Math.Truncate(${args[0]})`
      case '符号':
        if (argExprs && this.exprType(argExprs[0]) === 'Csay十进制') return `Csay十进制.符号(${this.arg(argExprs[0], 'Csay十进制', rendered?.[0])})`
        return `Math.Sign(${args[0]})`
      case '最大':
        if (argExprs && (this.exprType(argExprs[0]) === 'Csay十进制' || this.exprType(argExprs[1]) === 'Csay十进制')) {
          return `Csay十进制.最大(${this.arg(argExprs[0], 'Csay十进制', rendered?.[0])}, ${this.arg(argExprs[1], 'Csay十进制', rendered?.[1])})`
        }
        return `Math.Max(${args[0]}, ${args[1]})`
      case '最小':
        if (argExprs && (this.exprType(argExprs[0]) === 'Csay十进制' || this.exprType(argExprs[1]) === 'Csay十进制')) {
          return `Csay十进制.最小(${this.arg(argExprs[0], 'Csay十进制', rendered?.[0])}, ${this.arg(argExprs[1], 'Csay十进制', rendered?.[1])})`
        }
        return `Math.Min(${args[0]}, ${args[1]})`
      case '圆周率':
        return 'Math.PI'
      case '四舍五入':
        if (this.exprType(argExprs?.[0]) === 'Csay十进制') return `Csay十进制.四舍五入(${args[0]})`
        return `(int)Math.Round((double)(${args[0]}), MidpointRounding.AwayFromZero)`
      case '随机':
        return this.unity ? 'UnityEngine.Random.value' : '随机运行时.随机小数()'
      case '随机整数':
        return this.unity
          ? `Unity运行时.随机整数(${args.join(', ')})`
          : `随机运行时.随机整数(${args.join(', ')})`
      case '随机种子':
        return this.unity
          ? `Unity运行时.随机种子(${args[0]})`
          : `随机运行时.随机种子(${args[0]})`
      case 'JSON字符串':
        return `Csay运行时.JSON字符串(${args[0]})`
      case 'JSON序列化': {
        const valueType = argExprs?.[0] === undefined ? '' : (this.exprType(argExprs[0]) ?? '')
        if (valueType.startsWith('List<')) {
          return `Csay运行时.JSON序列化(${args[0]} ?? new ${valueType}())`
        }
        return `Csay运行时.JSON序列化(${args[0]})`
      }
      case 'JSON解析':
        return `Csay运行时.JSON解析(${args[0]})`
      case 'JSON取值':
        return `Csay运行时.JSON取值(${args[0]}, ${args[1]})`
      case 'JSON设置':
        return `Csay运行时.JSON设置(${args[0]}, ${args[1]}, ${args[2]})`
      case '正则匹配':
        return `Csay运行时.正则匹配(${args[0]}, ${args[1]})`
      case '正则查找':
        return `Csay运行时.正则查找(${args[0]}, ${args[1]})`
      case '正则查找全部':
        return `Csay运行时.正则查找全部(${args[0]}, ${args[1]})`
      case '正则取匹配':
        return `Csay运行时.正则取匹配(${args[0]}, ${args[1]})`
      case '正则取匹配全部':
        return `Csay运行时.正则取匹配全部(${args[0]}, ${args[1]})`
      case '正则捕获':
        return `Csay运行时.正则捕获(${args[0]}, ${args[1]})`
      case '正则转义':
        return `Csay运行时.正则转义(${args[0]})`
      case '正则分割':
        return `Csay运行时.正则分割(${args[0]}, ${args[1]})`
      case '正则替换':
        return `Csay运行时.正则替换(${args[0]}, ${args[1]}, ${args[2]})`
      case '正则替换全部':
        return `Csay运行时.正则替换全部(${args[0]}, ${args[1]}, ${args[2]})`
      case '系统平台':
        return 'Csay运行时.系统平台()'
      case '读环境变量':
        return `Csay运行时.读环境变量(${args[0]})`
      case '运行命令':
        return `Csay运行时.运行命令(${args[0]})`
      case '运行命令输出':
        return `Csay运行时.运行命令输出(${args[0]})`
      case '当前目录':
        return 'Directory.GetCurrentDirectory()'
      case '路径合并':
        return `Path.Combine(${args[0]}, ${args[1]})`
      case '路径存在':
        return `(File.Exists(${args[0]}) || Directory.Exists(${args[0]}))`
      case '目录列表':
        return `Csay运行时.目录列表(${args[0]})`
      case '创建目录':
        return `Csay运行时.创建目录(${args[0]})`
      case '删除文件':
        return `Csay运行时.删除文件(${args[0]})`
      case '删除目录':
        return `Csay运行时.删除目录(${args[0]})`
      case '是目录':
        return `Directory.Exists(${args[0]})`
      case '是文件':
        return `File.Exists(${args[0]})`
      case '文件大小':
        return `Csay运行时.文件大小(${args[0]})`
      case '读文件':
        return `File.ReadAllText(${args[0]})`
      case '写文件':
        return `Csay运行时.写文件(${args[0]}, ${args[1]})`
      case '打开文件':
        return `Csay运行时.打开文件(${args[0]}, ${args[1]})`
      case '读文件行':
        return `Csay运行时.读文件行(${args[0]})`
      case '写文件行':
        return `Csay运行时.写文件行(${args[0]}, ${args[1]})`
      case '文件末尾':
        return `Csay运行时.文件末尾(${args[0]})`
      case '关闭文件':
        return `Csay运行时.关闭文件(${args[0]})`
      case '当前时间':
        return 'Csay运行时.当前时间()'
      case '当前日期':
        return 'Csay运行时.当前日期()'
      case '时间戳':
        return 'Csay运行时.时间戳()'
      case '解析时间':
        return `Csay运行时.解析时间(${args[0]})`
      case '格式化时间':
        return `Csay运行时.格式化时间(${args.join(', ')})`
      case '本地化时间':
        return `Csay运行时.本地化时间(${args.join(', ')})`
      case '自身游戏对象':
        return this.unity ? 'gameObject' : null
      case '取事件系统':
        return this.unity ? 'UnityEngine.EventSystems.EventSystem.current' : null
      case '自身变换':
        return this.unity ? 'transform' : null
      case '取目标帧率':
        return this.unity ? 'Application.targetFrameRate' : null
      case '设目标帧率':
        return this.unity ? `Application.targetFrameRate = ${args[0]}` : null
      case '取全屏':
        return this.unity ? 'Screen.fullScreen' : null
      case '设全屏':
        return this.unity ? `Screen.fullScreen = ${args[0]}` : null
      case '取全屏模式':
        return this.unity ? 'Screen.fullScreenMode' : null
      case '设全屏模式':
        return this.unity ? `Screen.fullScreenMode = ${args[0]}` : null
      case '取屏幕亮度':
        return this.unity ? 'Screen.brightness' : null
      case '设屏幕亮度':
        return this.unity ? `Screen.brightness = (float)(${args[0]})` : null
      case '取安全区':
        return this.unity ? 'Screen.safeArea' : null
      case '取当前分辨率':
        return this.unity ? 'Screen.currentResolution' : null
      case '取支持分辨率':
        return this.unity ? 'new List<Resolution>(Screen.resolutions)' : null
      case '取屏幕方向':
        return this.unity ? 'Screen.orientation' : null
      case '设屏幕方向':
        return this.unity ? `Screen.orientation = ${args[0]}` : null
      case '保持屏幕常亮':
        return this.unity ? 'Screen.sleepTimeout = SleepTimeout.NeverSleep' : null
      case '恢复屏幕睡眠':
        return this.unity ? 'Screen.sleepTimeout = SleepTimeout.SystemSetting' : null
      case '取屏幕休眠超时':
        return this.unity ? 'Screen.sleepTimeout' : null
      case '设屏幕休眠超时':
        return this.unity ? `Screen.sleepTimeout = ${args[0]}` : null
      case '设分辨率':
        return this.unity ? `Screen.SetResolution(${args.join(', ')})` : null
      case '固定时间':
        return this.unity ? 'Time.fixedTime' : null
      case '取物理重力':
        return this.unity ? 'Physics.gravity' : null
      case '设物理重力':
        return this.unity ? `Physics.gravity = ${args[0]}` : null
      case '取物理2D重力':
        return this.unity ? 'Physics2D.gravity' : null
      case '设物理2D重力':
        return this.unity ? `Physics2D.gravity = ${args[0]}` : null
      case '取物理模拟模式':
        return this.unity ? 'Physics.simulationMode' : null
      case '设物理模拟模式':
        return this.unity ? `Physics.simulationMode = ${args[0]}` : null
      case '取物理2D模拟模式':
        return this.unity ? 'Physics2D.simulationMode' : null
      case '设物理2D模拟模式':
        return this.unity ? `Physics2D.simulationMode = ${args[0]}` : null
      case '取物理2D开始碰撞查询':
        return this.unity ? 'Physics2D.queriesStartInColliders' : null
      case '设物理2D开始碰撞查询':
        return this.unity ? `Physics2D.queriesStartInColliders = ${args[0]}` : null
      case '取物理2D速度迭代':
        return this.unity ? 'Physics2D.velocityIterations' : null
      case '设物理2D速度迭代':
        return this.unity ? `Physics2D.velocityIterations = ${args[0]}` : null
      case '取物理2D位置迭代':
        return this.unity ? 'Physics2D.positionIterations' : null
      case '设物理2D位置迭代':
        return this.unity ? `Physics2D.positionIterations = ${args[0]}` : null
      case '取物理查询触发器':
        return this.unity ? 'Physics.queriesHitTriggers' : null
      case '设物理查询触发器':
        return this.unity ? `Physics.queriesHitTriggers = ${args[0]}` : null
      case '取物理查询背面':
        return this.unity ? 'Physics.queriesHitBackfaces' : null
      case '设物理查询背面':
        return this.unity ? `Physics.queriesHitBackfaces = ${args[0]}` : null
      case '取物理2D查询触发器':
        return this.unity ? 'Physics2D.queriesHitTriggers' : null
      case '设物理2D查询触发器':
        return this.unity ? `Physics2D.queriesHitTriggers = ${args[0]}` : null
      case '取物理2D默认接触偏移':
        return this.unity ? 'Physics2D.defaultContactOffset' : null
      case '设物理2D默认接触偏移':
        return this.unity ? `Physics2D.defaultContactOffset = (float)(${args[0]})` : null
      case '取物理默认接触偏移':
        return this.unity ? 'Physics.defaultContactOffset' : null
      case '设物理默认接触偏移':
        return this.unity ? `Physics.defaultContactOffset = (float)(${args[0]})` : null
      case '取物理反弹阈值':
        return this.unity ? 'Physics.bounceThreshold' : null
      case '设物理反弹阈值':
        return this.unity ? `Physics.bounceThreshold = (float)(${args[0]})` : null
      case '取物理休眠阈值':
        return this.unity ? 'Physics.sleepThreshold' : null
      case '设物理休眠阈值':
        return this.unity ? `Physics.sleepThreshold = (float)(${args[0]})` : null
      case '取物理默认求解器迭代':
        return this.unity ? 'Physics.defaultSolverIterations' : null
      case '设物理默认求解器迭代':
        return this.unity ? `Physics.defaultSolverIterations = ${args[0]}` : null
      case '取物理默认求解器速度迭代':
        return this.unity ? 'Physics.defaultSolverVelocityIterations' : null
      case '设物理默认求解器速度迭代':
        return this.unity ? `Physics.defaultSolverVelocityIterations = ${args[0]}` : null
      case '同步物理变换':
        return this.unity ? 'Physics.SyncTransforms()' : null
      case '模拟物理':
        return this.unity ? `Physics.Simulate((float)(${args[0]}))` : null
      case '打印警告':
        return this.unity ? `UnityEngine.Debug.LogWarning(Csay运行时.显示(${args[0]}))` : null
      case '打印错误':
        return this.unity ? `UnityEngine.Debug.LogError(Csay运行时.显示(${args[0]}))` : null
      case '打印异常':
        return this.unity ? `UnityEngine.Debug.LogException(${args[0]})` : null
      case '绘制线':
        return this.unity ? `UnityEngine.Debug.DrawLine(${args[0]}, ${args[1]}, ${args[2]})` : null
      case '绘制线时长':
        return this.unity ? `UnityEngine.Debug.DrawLine(${args[0]}, ${args[1]}, ${args[2]}, (float)(${args[3]}))` : null
      case '绘制射线':
        return this.unity ? `UnityEngine.Debug.DrawRay(${args[0]}, ${args[1]}, ${args[2]})` : null
      case '绘制射线时长':
        return this.unity ? `UnityEngine.Debug.DrawRay(${args[0]}, ${args[1]}, ${args[2]}, (float)(${args[3]}))` : null
      case '同步物理2D变换':
        return this.unity ? 'Physics2D.SyncTransforms()' : null
      case '取层遮罩':
        return this.unity ? `LayerMask.GetMask(${args[0]})` : null
      case '层名称':
        return this.unity ? `LayerMask.LayerToName(${args[0]})` : null
      case '层索引':
        return this.unity ? `LayerMask.NameToLayer(${args[0]})` : null
      case '看向旋转':
        return this.unity ? `Quaternion.LookRotation(${args[0]})` : null
      case '插值旋转':
        return this.unity ? `Quaternion.Slerp(${args[0]}, ${args[1]}, (float)(${args[2]}))` : null
      case '轴角旋转':
        return this.unity ? `Quaternion.AngleAxis((float)(${args[1]}), ${args[0]})` : null
      case '从到旋转':
        return this.unity ? `Quaternion.FromToRotation(${args[0]}, ${args[1]})` : null
      case '欧拉旋转':
        return this.unity ? `Quaternion.Euler(${args[0]})` : null
      case '旋转欧拉角':
        return this.unity ? `${args[0]}.eulerAngles` : null
      case '旋转前':
        return this.unity ? `(${args[0]} * Vector3.forward)` : null
      case '旋转右':
        return this.unity ? `(${args[0]} * Vector3.right)` : null
      case '旋转上':
        return this.unity ? `(${args[0]} * Vector3.up)` : null
      case '找对象':
        if (!this.unity) return null
        return `GameObject.Find(${args[0]})`
      case '找对象标签':
        if (!this.unity) return null
        return `GameObject.FindWithTag(${args[0]})`
      case '找对象标签全部':
        if (!this.unity) return null
        return `new List<GameObject>(GameObject.FindGameObjectsWithTag(${args[0]}))`
      case '射线检测':
        return this.unity ? `Unity运行时.射线检测(${args.join(', ')})` : null
      case '球体投射':
        return this.unity ? `Unity运行时.球体投射(${args.join(', ')})` : null
      case '球体投射全部':
        return this.unity ? `Unity运行时.球体投射全部(${args.join(', ')})` : null
      case '盒体投射':
        return this.unity ? `Unity运行时.盒体投射(${args.join(', ')})` : null
      case '盒体投射全部':
        return this.unity ? `Unity运行时.盒体投射全部(${args.join(', ')})` : null
      case '胶囊投射':
        return this.unity ? `Unity运行时.胶囊投射(${args.join(', ')})` : null
      case '胶囊投射全部':
        return this.unity ? `Unity运行时.胶囊投射全部(${args.join(', ')})` : null
      case '球体投射遮罩':
        return this.unity ? `Unity运行时.球体投射遮罩(${args.join(', ')})` : null
      case '球体投射全部遮罩':
        return this.unity ? `Unity运行时.球体投射全部遮罩(${args.join(', ')})` : null
      case '盒体投射遮罩':
        return this.unity ? `Unity运行时.盒体投射遮罩(${args.join(', ')})` : null
      case '盒体投射全部遮罩':
        return this.unity ? `Unity运行时.盒体投射全部遮罩(${args.join(', ')})` : null
      case '胶囊投射遮罩':
        return this.unity ? `Unity运行时.胶囊投射遮罩(${args.join(', ')})` : null
      case '胶囊投射全部遮罩':
        return this.unity ? `Unity运行时.胶囊投射全部遮罩(${args.join(', ')})` : null
      case '线段检测':
        return this.unity ? `UnityEngine.Physics.Linecast(${args[0]}, ${args[1]})` : null
      case '射线检测全部':
        return this.unity
          ? `new List<RaycastHit>(UnityEngine.Physics.RaycastAll(${args[0]}, ${args[1]}, (float)(${args[2]})))`
          : null
      case '射线检测遮罩':
        return this.unity ? `Unity运行时.射线检测遮罩(${args.join(', ')})` : null
      case '射线检测全部遮罩':
        return this.unity
          ? `new List<RaycastHit>(UnityEngine.Physics.RaycastAll(${args[0]}, ${args[1]}, (float)(${args[2]}), ${args[3]}))`
          : null
      case '射线命中点':
        return this.unity ? `Unity运行时.射线命中点(${args.join(', ')})` : null
      case '射线命中距离':
        return this.unity ? `Unity运行时.射线命中距离(${args.join(', ')})` : null
      case '射线命中法线':
        return this.unity ? `Unity运行时.射线命中法线(${args.join(', ')})` : null
      case '射线命中对象':
        return this.unity ? `Unity运行时.射线命中对象(${args.join(', ')})` : null
      case '球体检测':
        return this.unity ? `Unity运行时.球体检测(${args.join(', ')})` : null
      case '重叠球':
        return this.unity
          ? `new List<Collider>(UnityEngine.Physics.OverlapSphere(${args[0]}, (float)(${args[1]})))`
          : null
      case '重叠球遮罩':
        return this.unity
          ? `new List<Collider>(UnityEngine.Physics.OverlapSphere(${args[0]}, (float)(${args[1]}), ${args[2]}))`
          : null
      case '检测胶囊':
        return this.unity
          ? `UnityEngine.Physics.CheckCapsule(${args[0]}, ${args[1]}, (float)(${args[2]}))`
          : null
      case '重叠胶囊':
        return this.unity
          ? `new List<Collider>(UnityEngine.Physics.OverlapCapsule(${args[0]}, ${args[1]}, (float)(${args[2]})))`
          : null
      case '重叠胶囊遮罩':
        return this.unity
          ? `new List<Collider>(UnityEngine.Physics.OverlapCapsule(${args[0]}, ${args[1]}, (float)(${args[2]}), ${args[3]}))`
          : null
      case '忽略碰撞':
        return this.unity ? `UnityEngine.Physics.IgnoreCollision(${args[0]}, ${args[1]})` : null
      case '忽略层碰撞':
        return this.unity ? `UnityEngine.Physics.IgnoreLayerCollision(${args[0]}, ${args[1]}, ${args[2]})` : null
      case '取忽略层碰撞':
        return this.unity ? `UnityEngine.Physics.GetIgnoreLayerCollision(${args[0]}, ${args[1]})` : null
      case '忽略碰撞2D':
        return this.unity ? `UnityEngine.Physics2D.IgnoreCollision(${args[0]}, ${args[1]})` : null
      case '忽略层碰撞2D':
        return this.unity ? `UnityEngine.Physics2D.IgnoreLayerCollision(${args[0]}, ${args[1]}, ${args[2]})` : null
      case '取忽略层碰撞2D':
        return this.unity ? `UnityEngine.Physics2D.GetIgnoreLayerCollision(${args[0]}, ${args[1]})` : null
      case '检测盒':
        return this.unity ? `UnityEngine.Physics.CheckBox(${args[0]}, ${args[1]}, ${args[2]})` : null
      case '重叠盒':
        return this.unity
          ? `new List<Collider>(UnityEngine.Physics.OverlapBox(${args[0]}, ${args[1]}, ${args[2]}))`
          : null
      case '重叠盒遮罩':
        return this.unity
          ? `new List<Collider>(UnityEngine.Physics.OverlapBox(${args[0]}, ${args[1]}, ${args[2]}, ${args[3]}))`
          : null
      case '射线检测2D':
        return this.unity ? `Unity运行时.射线检测2D(${args.join(', ')})` : null
      case '线段检测2D':
        return this.unity ? `UnityEngine.Physics2D.Linecast(${args[0]}, ${args[1]})` : null
      case '射线检测2D全部':
        return this.unity
          ? `new List<RaycastHit2D>(UnityEngine.Physics2D.RaycastAll(${args[0]}, ${args[1]}, (float)(${args[2]})))`
          : null
      case '射线检测2D遮罩':
        return this.unity ? `Unity运行时.射线检测2D遮罩(${args.join(', ')})` : null
      case '射线检测2D全部遮罩':
        return this.unity
          ? `new List<RaycastHit2D>(UnityEngine.Physics2D.RaycastAll(${args[0]}, ${args[1]}, (float)(${args[2]}), ${args[3]}))`
          : null
      case '盒体投射2D':
        return this.unity
          ? `(UnityEngine.Physics2D.BoxCast(${args[0]}, ${args[1]}, (float)(${args[2]}), ${args[3]}, (float)(${args[4]})).collider != null)`
          : null
      case '盒体投射2D全部':
        return this.unity
          ? `new List<RaycastHit2D>(UnityEngine.Physics2D.BoxCastAll(${args[0]}, ${args[1]}, (float)(${args[2]}), ${args[3]}, (float)(${args[4]})))`
          : null
      case '盒体投射2D遮罩':
        return this.unity
          ? `(UnityEngine.Physics2D.BoxCast(${args[0]}, ${args[1]}, (float)(${args[2]}), ${args[3]}, (float)(${args[4]}), ${args[5]}).collider != null)`
          : null
      case '盒体投射2D全部遮罩':
        return this.unity
          ? `new List<RaycastHit2D>(UnityEngine.Physics2D.BoxCastAll(${args[0]}, ${args[1]}, (float)(${args[2]}), ${args[3]}, (float)(${args[4]}), ${args[5]}))`
          : null
      case '胶囊投射2D':
        return this.unity
          ? `(UnityEngine.Physics2D.CapsuleCast(${args[0]}, ${args[1]}, ${args[2]}, (float)(${args[3]}), ${args[4]}, (float)(${args[5]})).collider != null)`
          : null
      case '胶囊投射2D全部':
        return this.unity
          ? `new List<RaycastHit2D>(UnityEngine.Physics2D.CapsuleCastAll(${args[0]}, ${args[1]}, ${args[2]}, (float)(${args[3]}), ${args[4]}, (float)(${args[5]})))`
          : null
      case '胶囊投射2D遮罩':
        return this.unity
          ? `(UnityEngine.Physics2D.CapsuleCast(${args[0]}, ${args[1]}, ${args[2]}, (float)(${args[3]}), ${args[4]}, (float)(${args[5]}), ${args[6]}).collider != null)`
          : null
      case '胶囊投射2D全部遮罩':
        return this.unity
          ? `new List<RaycastHit2D>(UnityEngine.Physics2D.CapsuleCastAll(${args[0]}, ${args[1]}, ${args[2]}, (float)(${args[3]}), ${args[4]}, (float)(${args[5]}), ${args[6]}))`
          : null
      case '射线命中2D点':
        return this.unity ? `Unity运行时.射线命中2D点(${args.join(', ')})` : null
      case '射线命中2D距离':
        return this.unity ? `Unity运行时.射线命中2D距离(${args.join(', ')})` : null
      case '射线命中2D法线':
        return this.unity ? `Unity运行时.射线命中2D法线(${args.join(', ')})` : null
      case '射线命中2D对象':
        return this.unity ? `Unity运行时.射线命中2D对象(${args.join(', ')})` : null
      case '重叠胶囊2D':
        return this.unity
          ? `new List<Collider2D>(UnityEngine.Physics2D.OverlapCapsuleAll(${args[0]}, ${args[1]}, ${args[2]}, (float)(${args[3]})))`
          : null
      case '重叠胶囊2D遮罩':
        return this.unity
          ? `new List<Collider2D>(UnityEngine.Physics2D.OverlapCapsuleAll(${args[0]}, ${args[1]}, ${args[2]}, (float)(${args[3]}), ${args[4]}))`
          : null
      case '重叠圆2D':
        return this.unity ? `Unity运行时.重叠圆2D(${args.join(', ')})` : null
      case '重叠圆2D遮罩':
        return this.unity
          ? `new List<Collider2D>(UnityEngine.Physics2D.OverlapCircleAll(${args[0]}, (float)(${args[1]}), ${args[2]}))`
          : null
      case '重叠盒2D':
        return this.unity
          ? `new List<Collider2D>(UnityEngine.Physics2D.OverlapBoxAll(${args[0]}, ${args[1]}, ${args[2]}))`
          : null
      case '重叠盒2D遮罩':
        return this.unity
          ? `new List<Collider2D>(UnityEngine.Physics2D.OverlapBoxAll(${args[0]}, ${args[1]}, (float)(${args[2]}), ${args[3]}))`
          : null
      case '重叠点2D':
        return this.unity ? `UnityEngine.Physics2D.OverlapPoint(${args[0]})` : null
      case '重叠点2D遮罩':
        return this.unity ? `UnityEngine.Physics2D.OverlapPoint(${args[0]}, ${args[1]})` : null
      case '重叠圆2D全部':
        return this.unity
          ? `new List<Collider2D>(UnityEngine.Physics2D.OverlapCircleAll(${args[0]}, (float)(${args[1]})))`
          : null
      case '重叠圆2D全部遮罩':
        return this.unity
          ? `new List<Collider2D>(UnityEngine.Physics2D.OverlapCircleAll(${args[0]}, (float)(${args[1]}), ${args[2]}))`
          : null
      case '重叠盒2D全部':
        return this.unity
          ? `new List<Collider2D>(UnityEngine.Physics2D.OverlapBoxAll(${args[0]}, ${args[1]}, ${args[2]}))`
          : null
      case '重叠盒2D全部遮罩':
        return this.unity
          ? `new List<Collider2D>(UnityEngine.Physics2D.OverlapBoxAll(${args[0]}, ${args[1]}, (float)(${args[2]}), ${args[3]}))`
          : null
      case '重叠点2D全部':
        return this.unity
          ? `new List<Collider2D>(UnityEngine.Physics2D.OverlapPointAll(${args[0]}))`
          : null
      case '重叠点2D全部遮罩':
        return this.unity
          ? `new List<Collider2D>(UnityEngine.Physics2D.OverlapPointAll(${args[0]}, ${args[1]}))`
          : null
      case '退出游戏':
        return this.unity ? 'Application.Quit()' : null
      case '取时间缩放':
        return this.unity ? 'Time.timeScale' : null
      case '设时间缩放':
        return this.unity ? `Time.timeScale = (float)(${args[0]})` : null
      case '取固定帧间隔':
        return this.unity ? 'Time.fixedDeltaTime' : null
      case '设固定帧间隔':
        return this.unity ? `Time.fixedDeltaTime = (float)(${args[0]})` : null
      case '持久化目录':
        return this.unity ? 'Application.persistentDataPath' : null
      case '取应用版本':
        return this.unity ? 'Application.version' : null
      case '取应用标识':
        return this.unity ? 'Application.identifier' : null
      case '取产品名':
        return this.unity ? 'Application.productName' : null
      case '取公司名':
        return this.unity ? 'Application.companyName' : null
      case '取是否编辑器':
        return this.unity ? 'Application.isEditor' : null
      case '取运行平台':
        return this.unity ? 'Application.platform' : null
      case '取是移动平台':
        return this.unity ? 'Application.isMobilePlatform' : null
      case '取应用聚焦':
        return this.unity ? 'Application.isFocused' : null
      case '取系统语言':
        return this.unity ? 'Application.systemLanguage' : null
      case '取流数据路径':
        return this.unity ? 'Application.streamingAssetsPath' : null
      case '取临时缓存路径':
        return this.unity ? 'Application.temporaryCachePath' : null
      case '取应用数据路径':
        return this.unity ? 'Application.dataPath' : null
      case '取控制台日志路径':
        return this.unity ? 'Application.consoleLogPath' : null
      case '取引擎版本':
        return this.unity ? 'Application.unityVersion' : null
      case '取系统内存':
        return this.unity ? 'SystemInfo.systemMemorySize' : null
      case '取处理器数量':
        return this.unity ? 'SystemInfo.processorCount' : null
      case '取显卡名称':
        return this.unity ? 'SystemInfo.graphicsDeviceName' : null
      case '取显卡内存':
        return this.unity ? 'SystemInfo.graphicsMemorySize' : null
      case '取设备唯一标识':
        return this.unity ? 'SystemInfo.deviceUniqueIdentifier' : null
      case '重载场景':
        return this.unity ? 'UnityEngine.SceneManagement.SceneManager.LoadScene(UnityEngine.SceneManagement.SceneManager.GetActiveScene().buildIndex)' : null
      case '鼠标按键':
        return this.unity ? `Input.GetMouseButton(${args[0]})` : null
      case '鼠标按下':
        return this.unity ? `Input.GetMouseButtonDown(${args[0]})` : null
      case '鼠标松开':
        return this.unity ? `Input.GetMouseButtonUp(${args[0]})` : null
      case '鼠标滚轮':
        return this.unity ? 'Input.mouseScrollDelta.y' : null
      case '取模拟鼠标触摸':
        return this.unity ? 'Input.simulateMouseWithTouches' : null
      case '设模拟鼠标触摸':
        return this.unity ? `Input.simulateMouseWithTouches = ${args[0]}` : null
      case '取多点触控':
        return this.unity ? 'Input.multiTouchEnabled' : null
      case '设多点触控':
        return this.unity ? `Input.multiTouchEnabled = ${args[0]}` : null
      case '触摸数量':
        return this.unity ? 'Input.touchCount' : null
      case '触摸位置':
        return this.unity ? `Input.GetTouch(${args[0]}).position` : null
      case '触摸移动':
        return this.unity ? `Input.GetTouch(${args[0]}).deltaPosition` : null
      case '触摸阶段':
        return this.unity ? `Input.GetTouch(${args[0]}).phase` : null
      case '触摸压力':
        return this.unity ? `Input.GetTouch(${args[0]}).pressure` : null
      case '触摸半径':
        return this.unity ? `Input.GetTouch(${args[0]}).radius` : null
      case '主相机':
        return this.unity ? 'Camera.main' : null
      case '实例化':
        return this.unity ? `UnityEngine.Object.Instantiate<GameObject>(${args[0]})` : null
      case '实例化位置':
        return this.unity
          ? `UnityEngine.Object.Instantiate<GameObject>(${args[0]}, ${args[1]}, ${args[2]})`
          : null
      case '实例化父级':
        return this.unity
          ? `UnityEngine.Object.Instantiate<GameObject>(${args[0]}, ${args[1]}, ${args[2]}, ${args[3]})`
          : null
      case '销毁延迟':
        return this.unity ? `UnityEngine.Object.Destroy(${args[0]}, (float)(${args[1]}))` : null
      case '立即销毁':
        return this.unity ? `UnityEngine.Object.DestroyImmediate(${args[0]})` : null
      case '不销毁对象':
        return this.unity ? `UnityEngine.Object.DontDestroyOnLoad(${args[0]})` : null
      case '加载场景':
        return this.unity ? `UnityEngine.SceneManagement.SceneManager.LoadScene(${args[0]})` : null
      case '异步加载场景':
        return this.unity ? `UnityEngine.SceneManagement.SceneManager.LoadSceneAsync(${args[0]})` : null
      case '当前场景名':
        return this.unity ? 'UnityEngine.SceneManagement.SceneManager.GetActiveScene().name' : null
      case '取场景索引':
        return this.unity ? 'UnityEngine.SceneManagement.SceneManager.GetActiveScene().buildIndex' : null
      case '取场景路径':
        return this.unity ? 'UnityEngine.SceneManagement.SceneManager.GetActiveScene().path' : null
      case '取场景根对象':
        return this.unity ? 'new List<UnityEngine.GameObject>(UnityEngine.SceneManagement.SceneManager.GetActiveScene().GetRootGameObjects())' : null
      case '取场景数量':
        return this.unity ? 'UnityEngine.SceneManagement.SceneManager.sceneCount' : null
      case '加载场景索引':
        return this.unity ? `UnityEngine.SceneManagement.SceneManager.LoadScene(${args[0]})` : null
      case '加载场景叠加':
        return this.unity ? `UnityEngine.SceneManagement.SceneManager.LoadScene(${args[0]}, UnityEngine.SceneManagement.LoadSceneMode.Additive)` : null
      case '加载场景索引叠加':
        return this.unity ? `UnityEngine.SceneManagement.SceneManager.LoadScene(${args[0]}, UnityEngine.SceneManagement.LoadSceneMode.Additive)` : null
      case '设活动场景':
        return this.unity ? `UnityEngine.SceneManagement.SceneManager.SetActiveScene(UnityEngine.SceneManagement.SceneManager.GetSceneByName(${args[0]}))` : null
      case '取场景名':
        return this.unity ? `UnityEngine.SceneManagement.SceneManager.GetSceneAt(${args[0]}).name` : null
      case '取场景已加载':
        return this.unity ? `UnityEngine.SceneManagement.SceneManager.GetSceneByName(${args[0]}).isLoaded` : null
      case '卸载场景':
        return this.unity ? `UnityEngine.SceneManagement.SceneManager.UnloadSceneAsync(${args[0]})` : null
      case '卸载场景索引':
        return this.unity ? `UnityEngine.SceneManagement.SceneManager.UnloadSceneAsync(${args[0]})` : null
      case '导航可采样':
        return this.unity ? `Unity运行时.导航可采样(${args[0]}, ${args[1]})` : null
      case '取导航采样点':
        return this.unity ? `Unity运行时.取导航采样点(${args[0]}, ${args[1]})` : null
      case '导航射线检测':
        return this.unity ? `Unity运行时.导航射线检测(${args[0]}, ${args[1]})` : null
      case '取导航射线目标':
        return this.unity ? `Unity运行时.取导航射线目标(${args[0]}, ${args[1]})` : null
      case '取导航网格三角数量':
        return this.unity ? 'Unity运行时.取导航网格三角数量()' : null
      case '新建动画曲线':
        return this.unity ? 'new UnityEngine.AnimationCurve()' : null
      case '取偏好':
        return this.unity ? `PlayerPrefs.GetString(${args[0]}, ${args[1]})` : null
      case '设偏好':
        return this.unity ? `PlayerPrefs.SetString(${args[0]}, ${args[1]})` : null
      case '删偏好':
        return this.unity ? `PlayerPrefs.DeleteKey(${args[0]})` : null
      case '保存偏好':
        return this.unity ? 'PlayerPrefs.Save()' : null
      case '取偏好整数':
        return this.unity ? `PlayerPrefs.GetInt(${args[0]}, ${args[1]})` : null
      case '设偏好整数':
        return this.unity ? `PlayerPrefs.SetInt(${args[0]}, ${args[1]})` : null
      case '取偏好浮点':
        return this.unity ? `PlayerPrefs.GetFloat(${args[0]}, (float)(${args[1]}))` : null
      case '设偏好浮点':
        return this.unity ? `PlayerPrefs.SetFloat(${args[0]}, (float)(${args[1]}))` : null
      case '加载预制体':
        return this.unity ? `Resources.Load<GameObject>(${args[0]})` : null
      case '加载音频':
        return this.unity ? `Resources.Load<AudioClip>(${args[0]})` : null
      case '加载精灵':
        return this.unity ? `Resources.Load<Sprite>(${args[0]})` : null
      case '加载纹理':
        return this.unity ? `Resources.Load<Texture2D>(${args[0]})` : null
      case '加载视频':
        return this.unity ? `Resources.Load<UnityEngine.Video.VideoClip>(${args[0]})` : null
      case '加载精灵图集':
        return this.unity ? `Resources.Load<UnityEngine.U2D.SpriteAtlas>(${args[0]})` : null
      case '加载音频混合器':
        return this.unity ? `Resources.Load<UnityEngine.Audio.AudioMixer>(${args[0]})` : null
      case '加载字体':
        return this.unity ? `Resources.Load<Font>(${args[0]})` : null
      case '加载物理材质2D':
        return this.unity ? `Resources.Load<UnityEngine.PhysicsMaterial2D>(${args[0]})` : null
      case '加载材质':
        return this.unity ? `Resources.Load<Material>(${args[0]})` : null
      case '新建材质属性块':
        return this.unity ? `new UnityEngine.MaterialPropertyBlock()` : null
      case '新建渲染纹理':
        return this.unity ? `new UnityEngine.RenderTexture((int)(${args[0]}), (int)(${args[1]}), (int)(${args[2]}))` : null
      case '新建渲染纹理格式':
        return this.unity ? `new UnityEngine.RenderTexture((int)(${args[0]}), (int)(${args[1]}), (int)(${args[2]}), ${args[3]})` : null
      case '加载着色器':
        return this.unity ? `Resources.Load<Shader>(${args[0]})` : null
      case '加载资源包':
        return this.unity ? `UnityEngine.AssetBundle.LoadFromFile(${args[0]})` : null
      case '取资源包预制体':
        return this.unity ? `${args[0]}.LoadAsset<GameObject>(${args[1]})` : null
      case '取资源包全部预制体':
        return this.unity ? `new List<GameObject>(${args[0]}.LoadAllAssets<GameObject>())` : null
      case '播放音效':
        return this.unity ? `AudioSource.PlayClipAtPoint(${args[0]}, ${args[1]})` : null
      case '取全局音量':
        return this.unity ? 'AudioListener.volume' : null
      case '设全局音量':
        return this.unity ? `AudioListener.volume = (float)(${args[0]})` : null
      case '取音频暂停':
        return this.unity ? 'AudioListener.pause' : null
      case '设音频暂停':
        return this.unity ? `AudioListener.pause = ${args[0]}` : null
      case '取着色器全局浮点':
        return this.unity ? `UnityEngine.Shader.GetGlobalFloat(${args[0]})` : null
      case '设着色器全局浮点':
        return this.unity ? `UnityEngine.Shader.SetGlobalFloat(${args[0]}, (float)(${args[1]}))` : null
      case '取着色器全局整数':
        return this.unity ? `UnityEngine.Shader.GetGlobalInt(${args[0]})` : null
      case '设着色器全局整数':
        return this.unity ? `UnityEngine.Shader.SetGlobalInt(${args[0]}, ${args[1]})` : null
      case '取着色器全局颜色':
        return this.unity ? `UnityEngine.Shader.GetGlobalColor(${args[0]})` : null
      case '设着色器全局颜色':
        return this.unity ? `UnityEngine.Shader.SetGlobalColor(${args[0]}, ${args[1]})` : null
      case '取着色器全局向量':
        return this.unity ? `UnityEngine.Shader.GetGlobalVector(${args[0]})` : null
      case '设着色器全局向量':
        return this.unity ? `UnityEngine.Shader.SetGlobalVector(${args[0]}, ${args[1]})` : null
      case '取着色器全局纹理':
        return this.unity ? `UnityEngine.Shader.GetGlobalTexture(${args[0]})` : null
      case '设着色器全局纹理':
        return this.unity ? `UnityEngine.Shader.SetGlobalTexture(${args[0]}, ${args[1]})` : null
      case '启用着色器关键字':
        return this.unity ? `UnityEngine.Shader.EnableKeyword(${args[0]})` : null
      case '禁用着色器关键字':
        return this.unity ? `UnityEngine.Shader.DisableKeyword(${args[0]})` : null
      case '取着色器关键字启用':
        return this.unity ? `UnityEngine.Shader.IsKeywordEnabled(${args[0]})` : null
      case '图形复制':
        return this.unity ? `UnityEngine.Graphics.Blit(${args[0]}, ${args[1]})` : null
      case '图形复制材质':
        return this.unity ? `UnityEngine.Graphics.Blit(${args[0]}, ${args[1]}, ${args[2]})` : null
      case '取设备型号':
        return this.unity ? 'SystemInfo.deviceModel' : null
      case '取操作系统':
        return this.unity ? 'SystemInfo.operatingSystem' : null
      case '取设备名称':
        return this.unity ? 'SystemInfo.deviceName' : null
      case '取设备类型':
        return this.unity ? 'SystemInfo.deviceType' : null
      case '取处理器类型':
        return this.unity ? 'SystemInfo.processorType' : null
      case '取图形设备版本':
        return this.unity ? 'SystemInfo.graphicsDeviceVersion' : null
      case '取电池电量':
        return this.unity ? 'SystemInfo.batteryLevel' : null
      case '取电池状态':
        return this.unity ? 'SystemInfo.batteryStatus' : null
      case '取网络可达性':
        return this.unity ? 'Application.internetReachability' : null
      case '取支持实例化':
        return this.unity ? 'SystemInfo.supportsInstancing' : null
      case '取支持计算着色器':
        return this.unity ? 'SystemInfo.supportsComputeShaders' : null
      case '取运行中':
        return this.unity ? 'Application.isPlaying' : null
      case '取总分配内存':
        return this.unity ? 'UnityEngine.Profiling.Profiler.GetTotalAllocatedMemoryLong()' : null
      case '取总保留内存':
        return this.unity ? 'UnityEngine.Profiling.Profiler.GetTotalReservedMemoryLong()' : null
      case '取未使用保留内存':
        return this.unity ? 'UnityEngine.Profiling.Profiler.GetTotalUnusedReservedMemoryLong()' : null
      case '取脚本内存':
        return this.unity ? 'UnityEngine.Profiling.Profiler.GetMonoUsedSizeLong()' : null
      case '打开网址':
        return this.unity ? `Application.OpenURL(${args[0]})` : null
      case '取质量等级':
        return this.unity ? 'QualitySettings.GetQualityLevel()' : null
      case '设质量等级':
        return this.unity ? `QualitySettings.SetQualityLevel(${args[0]})` : null
      case '取垂直同步':
        return this.unity ? 'QualitySettings.vSyncCount' : null
      case '设垂直同步':
        return this.unity ? `QualitySettings.vSyncCount = ${args[0]}` : null
      case '取阴影距离':
        return this.unity ? 'QualitySettings.shadowDistance' : null
      case '设阴影距离':
        return this.unity ? `QualitySettings.shadowDistance = (float)(${args[0]})` : null
      case '取阴影级联':
        return this.unity ? 'QualitySettings.shadowCascades' : null
      case '设阴影级联':
        return this.unity ? `QualitySettings.shadowCascades = ${args[0]}` : null
      case '取抗锯齿':
        return this.unity ? 'QualitySettings.antiAliasing' : null
      case '设抗锯齿':
        return this.unity ? `QualitySettings.antiAliasing = ${args[0]}` : null
      case '取各向异性过滤':
        return this.unity ? 'QualitySettings.anisotropicFiltering' : null
      case '设各向异性过滤':
        return this.unity ? `QualitySettings.anisotropicFiltering = ${args[0]}` : null
      case '取皮肤权重':
        return this.unity ? 'QualitySettings.skinWeights' : null
      case '设皮肤权重':
        return this.unity ? `QualitySettings.skinWeights = ${args[0]}` : null
      case '取最大排队帧':
        return this.unity ? 'QualitySettings.maxQueuedFrames' : null
      case '设最大排队帧':
        return this.unity ? `QualitySettings.maxQueuedFrames = ${args[0]}` : null
      case '取异步上传时间片':
        return this.unity ? 'QualitySettings.asyncUploadTimeSlice' : null
      case '设异步上传时间片':
        return this.unity ? `QualitySettings.asyncUploadTimeSlice = ${args[0]}` : null
      case '取异步上传缓冲大小':
        return this.unity ? 'QualitySettings.asyncUploadBufferSize' : null
      case '设异步上传缓冲大小':
        return this.unity ? `QualitySettings.asyncUploadBufferSize = ${args[0]}` : null
      case '取广告牌面向相机':
        return this.unity ? 'QualitySettings.billboardsFaceCameraPosition' : null
      case '设广告牌面向相机':
        return this.unity ? `QualitySettings.billboardsFaceCameraPosition = ${args[0]}` : null
      case '取固定DPI缩放':
        return this.unity ? 'QualitySettings.resolutionScalingFixedDPIFactor' : null
      case '设固定DPI缩放':
        return this.unity ? `QualitySettings.resolutionScalingFixedDPIFactor = (float)(${args[0]})` : null
      case '取像素灯光数量':
        return this.unity ? 'QualitySettings.pixelLightCount' : null
      case '设像素灯光数量':
        return this.unity ? `QualitySettings.pixelLightCount = ${args[0]}` : null
      case '取纹理LOD偏移':
        return this.unity ? 'QualitySettings.lodBias' : null
      case '设纹理LOD偏移':
        return this.unity ? `QualitySettings.lodBias = (float)(${args[0]})` : null
      case '取最大LOD等级':
        return this.unity ? 'QualitySettings.maximumLODLevel' : null
      case '设最大LOD等级':
        return this.unity ? `QualitySettings.maximumLODLevel = ${args[0]}` : null
      case '取纹理质量':
        return this.unity ? 'Unity运行时.取纹理质量()' : null
      case '设纹理质量':
        return this.unity ? `Unity运行时.设纹理质量(${args[0]})` : null
      case '取实时反射探针':
        return this.unity ? 'QualitySettings.realtimeReflectionProbes' : null
      case '设实时反射探针':
        return this.unity ? `QualitySettings.realtimeReflectionProbes = ${args[0]}` : null
      case '取环境光强度':
        return this.unity ? 'RenderSettings.ambientIntensity' : null
      case '设环境光强度':
        return this.unity ? `RenderSettings.ambientIntensity = (float)(${args[0]})` : null
      case '取反射强度':
        return this.unity ? 'RenderSettings.reflectionIntensity' : null
      case '设反射强度':
        return this.unity ? `RenderSettings.reflectionIntensity = (float)(${args[0]})` : null
      case '取环境光模式':
        return this.unity ? 'RenderSettings.ambientMode' : null
      case '设环境光模式':
        return this.unity ? `RenderSettings.ambientMode = ${args[0]}` : null
      case '取环境天空盒':
        return this.unity ? 'RenderSettings.skybox' : null
      case '设环境天空盒':
        return this.unity ? `RenderSettings.skybox = ${args[0]}` : null
      case '取环境光':
        return this.unity ? 'RenderSettings.ambientLight' : null
      case '设环境光':
        return this.unity ? `RenderSettings.ambientLight = ${args[0]}` : null
      case '取环境天空颜色':
        return this.unity ? 'RenderSettings.ambientSkyColor' : null
      case '设环境天空颜色':
        return this.unity ? `RenderSettings.ambientSkyColor = ${args[0]}` : null
      case '取环境赤道颜色':
        return this.unity ? 'RenderSettings.ambientEquatorColor' : null
      case '设环境赤道颜色':
        return this.unity ? `RenderSettings.ambientEquatorColor = ${args[0]}` : null
      case '取环境地面颜色':
        return this.unity ? 'RenderSettings.ambientGroundColor' : null
      case '设环境地面颜色':
        return this.unity ? `RenderSettings.ambientGroundColor = ${args[0]}` : null
      case '取环境太阳':
        return this.unity ? 'RenderSettings.sun' : null
      case '设环境太阳':
        return this.unity ? `RenderSettings.sun = ${args[0]}` : null
      case '取雾启用':
        return this.unity ? 'RenderSettings.fog' : null
      case '设雾启用':
        return this.unity ? `RenderSettings.fog = ${args[0]}` : null
      case '取雾颜色':
        return this.unity ? 'RenderSettings.fogColor' : null
      case '设雾颜色':
        return this.unity ? `RenderSettings.fogColor = ${args[0]}` : null
      case '取雾模式':
        return this.unity ? 'RenderSettings.fogMode' : null
      case '设雾模式':
        return this.unity ? `RenderSettings.fogMode = ${args[0]}` : null
      case '取雾密度':
        return this.unity ? 'RenderSettings.fogDensity' : null
      case '设雾密度':
        return this.unity ? `RenderSettings.fogDensity = (float)(${args[0]})` : null
      case '取雾起点':
        return this.unity ? 'RenderSettings.fogStartDistance' : null
      case '设雾起点':
        return this.unity ? `RenderSettings.fogStartDistance = (float)(${args[0]})` : null
      case '取雾终点':
        return this.unity ? 'RenderSettings.fogEndDistance' : null
      case '设雾终点':
        return this.unity ? `RenderSettings.fogEndDistance = (float)(${args[0]})` : null
      case '取后台运行':
        return this.unity ? 'Application.runInBackground' : null
      case '设后台运行':
        return this.unity ? `Application.runInBackground = ${args[0]}` : null
      case '取最大帧间隔':
        return this.unity ? 'Time.maximumDeltaTime' : null
      case '设最大帧间隔':
        return this.unity ? `Time.maximumDeltaTime = (float)(${args[0]})` : null
      case '帧间隔':
        return this.unity ? 'Time.deltaTime' : null
      case '取平滑帧间隔':
        return this.unity ? 'Time.smoothDeltaTime' : null
      case '取关卡时间':
        return this.unity ? 'Time.timeSinceLevelLoad' : null
      case '帧计数':
        return this.unity ? 'Time.frameCount' : null
      case '运行时间':
        return this.unity ? 'Time.realtimeSinceStartup' : null
      case '取游戏时间':
        return this.unity ? 'Time.time' : null
      case '取未缩放时间':
        return this.unity ? 'Time.unscaledTime' : null
      case '取未缩放帧间隔':
        return this.unity ? 'Time.unscaledDeltaTime' : null
      case '取固定未缩放时间':
        return this.unity ? 'Time.fixedUnscaledTime' : null
      case '取固定未缩放帧间隔':
        return this.unity ? 'Time.fixedUnscaledDeltaTime' : null
      case '取帧率':
        return this.unity ? '(1.0f / Time.deltaTime)' : null
      case '取捕获帧率':
        return this.unity ? 'Time.captureFramerate' : null
      case '设捕获帧率':
        return this.unity ? `Time.captureFramerate = ${args[0]}` : null
      case '截屏':
        return this.unity ? `UnityEngine.ScreenCapture.CaptureScreenshot(${args[0]})` : null
      case '截屏超采样':
        return this.unity ? `UnityEngine.ScreenCapture.CaptureScreenshot(${args[0]}, ${args[1]})` : null
      case '屏幕宽度':
        return this.unity ? 'Screen.width' : null
      case '屏幕高度':
        return this.unity ? 'Screen.height' : null
      case '取屏幕DPI':
        return this.unity ? 'Screen.dpi' : null
      case '取显示宽度':
        return this.unity ? 'Screen.currentResolution.width' : null
      case '取显示高度':
        return this.unity ? 'Screen.currentResolution.height' : null
      case '取显示器数量':
        return this.unity ? 'UnityEngine.Display.displays.Length' : null
      case '取显示器宽度':
        return this.unity ? `UnityEngine.Display.displays[${args[0]}].systemWidth` : null
      case '取显示器高度':
        return this.unity ? `UnityEngine.Display.displays[${args[0]}].systemHeight` : null
      case '取显示器活动':
        return this.unity ? `UnityEngine.Display.displays[${args[0]}].active` : null
      case '取显示器渲染宽度':
        return this.unity ? `UnityEngine.Display.displays[${args[0]}].renderingWidth` : null
      case '取显示器渲染高度':
        return this.unity ? `UnityEngine.Display.displays[${args[0]}].renderingHeight` : null
      case '设显示器渲染分辨率':
        return this.unity ? `UnityEngine.Display.displays[${args[0]}].SetRenderingResolution(${args[1]}, ${args[2]})` : null
      case '激活显示器':
        return this.unity ? `UnityEngine.Display.displays[${args[0]}].Activate()` : null
      case '鼠标位置':
        return this.unity ? 'Input.mousePosition' : null
      case '轴':
        return this.unity ? `Input.GetAxis(${args[0]})` : null
      case '轴原始':
        return this.unity ? `Input.GetAxisRaw(${args[0]})` : null
      case '任意键按下':
        return this.unity ? 'Input.anyKeyDown' : null
      case '输入文本':
        return this.unity ? 'Input.inputString' : null
      case '按键':
        return this.unity ? `Input.GetKey((KeyCode)System.Enum.Parse(typeof(KeyCode), ${args[0]}))` : null
      case '按键按下':
        return this.unity ? `Input.GetKeyDown((KeyCode)System.Enum.Parse(typeof(KeyCode), ${args[0]}))` : null
      case '按键松开':
        return this.unity ? `Input.GetKeyUp((KeyCode)System.Enum.Parse(typeof(KeyCode), ${args[0]}))` : null
      case '输入按钮':
        return this.unity ? `Input.GetButton(${args[0]})` : null
      case '输入按钮按下':
        return this.unity ? `Input.GetButtonDown(${args[0]})` : null
      case '输入按钮松开':
        return this.unity ? `Input.GetButtonUp(${args[0]})` : null
      case '隐藏鼠标':
        return this.unity ? `Cursor.visible = !${args[0]}` : null
      case '锁定鼠标':
        return this.unity ? `Cursor.lockState = ${args[0]} ? CursorLockMode.Locked : CursorLockMode.None` : null
      case '取鼠标可见':
        return this.unity ? 'Cursor.visible' : null
      case '设鼠标可见':
        return this.unity ? `Cursor.visible = ${args[0]}` : null
      case '取鼠标锁定':
        return this.unity ? 'Cursor.lockState == CursorLockMode.Locked' : null
      case '设鼠标锁定':
        return this.unity ? `Cursor.lockState = ${args[0]} ? CursorLockMode.Locked : CursorLockMode.None` : null
      case '设鼠标光标':
        return this.unity ? `Cursor.SetCursor(${args[0]}, ${args[1]}, ${args[2]})` : null
      case '取鼠标锁定模式':
        return this.unity ? 'Cursor.lockState' : null
      case '设鼠标锁定模式':
        return this.unity ? `Cursor.lockState = ${args[0]}` : null
      case '取加速度':
        return this.unity ? 'Input.acceleration' : null
      case '取陀螺仪启用':
        return this.unity ? 'Input.gyro.enabled' : null
      case '设陀螺仪启用':
        return this.unity ? `Input.gyro.enabled = ${args[0]}` : null
      case '取陀螺仪姿态':
        return this.unity ? 'Input.gyro.attitude' : null
      case '输入':
        return 'Console.ReadLine()'
      case '命令行参数':
        return 'new List<string>(Environment.GetCommandLineArgs())'
      case '回收':
        return 'GC.Collect()'
      case '内存字节数':
        return '(int)GC.GetTotalMemory(false)'
      case '内存块数':
        return '(int)(GC.GetTotalMemory(false) / 1024)'
      case '退出':
        return `Environment.Exit(${args[0]})`
      default:
        return null
    }
  }

  /** Csay 的 ?. 返回结果类型的默认值，而 C# 返回 null，需要补默认值。 */
  private nullSafe(raw: string, member: string, t = this.memberTypes.get(member)): string {
    if (t === undefined) return raw
    const type = this.resolveType(t)
    if (type === 'void') return raw
    if (type === 'string') return `(${raw} ?? "")`
    if (type === 'bool') return `(${raw} ?? false)`
    if (type === 'float') return `(${raw} ?? 0f)`
    if (type === 'double') return `(${raw} ?? 0.0)`
    if (type === 'char') return `(${raw} ?? '\\0')`
    if (type.endsWith('[]') || type.startsWith('List<') || type.startsWith('Dictionary<') ||
        type.startsWith('HashSet<') || type.startsWith('Queue<') || type.startsWith('Stack<')) {
      return raw
    }
    if (PRIM[type] !== undefined || type === 'long' || type === 'uint' || type === 'ulong' ||
        type === 'short' || type === 'ushort' || type === 'byte' || type === 'sbyte') {
      return `(${raw} ?? default(${type}))`
    }
    return raw
  }

  private unityMember(e: Extract<Expr, { kind: 'member' }>, alias: UnityAliasMember, call = ''): string {
    const owner = alias.static ? `global::${alias.nativeOwner}` : this.expr(e.target)
    const value = `${owner}${e.nullSafe ? '?.' : '.'}${alias.nativeName}${call}`
    return e.nullSafe ? this.nullSafe(value, e.name, alias.type) : value
  }

  private isString(target: Expr): boolean {
    return target.kind === 'string' || this.exprType(target) === 'string'
  }

  private arrayElemType(first: Expr): string | null {
    switch (first.kind) {
      case 'int': return 'int'
      case 'float': return 'double'
      case 'string': return 'string'
      case 'char': return 'char'
      case 'bool': return 'bool'
      case 'new': return this.resolveType(first.type)
      case 'array': {
        const inner = first.elems.length > 0 ? this.arrayElemType(first.elems[0]) : null
        return inner === null ? null : `List<${inner}>`
      }
      default: return null
    }
  }

  private memberPath(target: Expr): string | null {
    if (target.kind === 'name') return target.name
    if (target.kind === 'member') {
      const inner = this.memberPath(target.target)
      return inner === null ? null : `${inner}.${target.name}`
    }
    return null
  }

  private collectExprNames(node: unknown, out: Set<string>): void {
    if (node === null || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const item of node) this.collectExprNames(item, out)
      return
    }
    const rec = node as Record<string, unknown>
    if (rec.kind === 'name' && typeof rec.name === 'string') out.add(rec.name)
    for (const [key, value] of Object.entries(rec)) {
      if (key === 'line' || key === 'col' || key === 'type') continue
      this.collectExprNames(value, out)
    }
  }

  private exprType(target: Expr): string | undefined {
    switch (target.kind) {
      case 'binary': case 'call': case 'index': case 'paren': case 'unary': case 'postfix': break
      default: return this.inferExprType(target)
    }
    const types = this.expressionTypes ??= new WeakMap()
    const cached = types.get(target)
    if (cached !== undefined) return cached ?? undefined
    const inferred = this.inferExprType(target)
    types.set(target, inferred ?? null)
    return inferred
  }

  private inferExprType(target: Expr): string | undefined {
    if (target.kind === 'int') return 'long'
    if (target.kind === 'float') return 'double'
    let type: TypeRef | undefined
    if (target.kind === 'name') type = this.localTypes.get(target.name) ?? this.memberTypes.get(target.name)
    else if (target.kind === 'member') type = target.unityAlias?.type ?? this.memberTypes.get(target.name)
    else if (target.kind === 'call') {
      if (target.callee.kind === 'member') {
        if (target.textQuery) return target.callee.name === '截取' ? 'string' : 'bool'
        if (target.listQuery) {
          const output = target.typeArgs?.[0] === undefined ? undefined : this.resolveType(target.typeArgs[0])
          if (target.callee.name === '映射') return output === undefined ? undefined : `List<${output}>`
          if (target.callee.name === '归并') return output
          if (target.callee.name === '分组') {
            const elem = this.listQueryElement(target.callee.target, target.args[0])
            return elem === undefined || output === undefined ? undefined : `Dictionary<${output}, List<${elem}>>`
          }
          if (target.callee.name === '筛选') {
            const elem = this.listQueryElement(target.callee.target, target.args[0])
            return elem === undefined ? undefined : `List<${elem}>`
          }
          return 'bool'
        }
        type = target.callee.unityAlias?.type ?? this.memberTypes.get(target.callee.name)
      }
      else if (target.callee.kind === 'name') {
        const callable = this.localTypes.get(target.callee.name) ?? this.memberTypes.get(target.callee.name)
        if (callable?.kind === 'named') {
          const signature = builtinCallable(callable, this.typeKind.has(callable.name))
          if (signature) return this.resolveType(signature.ret)
        }
        const generic = this.genericFunctionReturns.get(target.callee.name)
        if (generic !== undefined) return this.resolveType(generic)
        if (target.callee.name === '取可空值' && target.args[0] !== undefined) {
          return this.exprType(target.args[0])?.replace(/\?$/, '')
        }
        if (target.callee.name === '绝对值' && target.args[0] && this.exprType(target.args[0]) === 'Csay十进制') return 'Csay十进制'
        if ((target.callee.name === '最大' || target.callee.name === '最小') &&
            target.args.some((a) => this.exprType(a) === 'Csay十进制')) return 'Csay十进制'
        type = this.memberTypes.get(target.callee.name)
      }
    } else if (target.kind === 'index') {
      const container = this.exprType(target.target)
      if (container?.startsWith('List<')) return container.slice(5, -1)
      if (container?.startsWith('Dictionary<')) {
        const inner = container.slice(11, -1)
        let depth = 0
        for (let i = 0; i < inner.length; i++) {
          if (inner[i] === '<') depth++
          else if (inner[i] === '>') depth--
          else if (inner[i] === ',' && depth === 0) return inner.slice(i + 1).trim()
        }
      }
    } else if (target.kind === 'binary') {
      const l = this.exprType(target.left)
      const r = this.exprType(target.right)
      if (target.op === '??' && l?.endsWith('?')) {
        return r === l.slice(0, -1) ? r : l
      }
      if (l === 'Csay十进制' || r === 'Csay十进制') return 'Csay十进制'
      if (l === 'double' || r === 'double') return 'double'
      if (l === 'float' || r === 'float') return 'float'
    } else if (target.kind === 'paren' || target.kind === 'unary' || target.kind === 'postfix') {
      return this.exprType(target.kind === 'paren' ? target.expr : target.operand)
    } else if (target.kind === 'cast') {
      return this.resolveType(target.type)
    }
    return type === undefined ? undefined : this.resolveType(type)
  }

  private collectionType(target: Expr): string | undefined {
    return this.exprType(target)
  }

  private listQueryElement(target: Expr, callback: Expr, paramIndex = 0): string | undefined {
    const source = target.kind === 'new' ? this.resolveType(target.type) : this.collectionType(target)
    if (source?.startsWith('List<')) return source.slice(5, -1)
    while (callback.kind === 'paren') callback = callback.expr
    if (callback.kind === 'lambda') return this.resolveType(callback.params[paramIndex].type)
    if (callback.kind === 'name') {
      const param = this.funcParams.get(callback.name)?.[0]?.[paramIndex]
      return param === undefined ? undefined : this.resolveType(param)
    }
    return undefined
  }

  private memberName(name: string): string {
    const map: Record<string, string> = {
      '数量': 'Count', '长度': 'Length', '信息': 'Message',
      '添加': 'Add', '追加': 'Add', '插入': 'Insert', '删除': 'RemoveAt', '清除': 'Clear',
      '包含': 'Contains', '转大写': 'ToUpper', '转小写': 'ToLower', '去空白': 'Trim',
    }
    return map[name] ?? name
  }

  // ---------------- 字面量 ----------------

  private charLit(code: number): string {
    if (code === 0x27) return "'\\''"
    if (code === 0x5c) return "'\\\\'"
    if (code === 0x0a) return "'\\n'"
    if (code === 0x0d) return "'\\r'"
    if (code === 0x09) return "'\\t'"
    if (code < 32) return `'\\u${code.toString(16).padStart(4, '0')}'`
    return `'${String.fromCharCode(code)}'`
  }

  private stringLit(e: Expr & { kind: 'string' }): string {
    const interp = e.interpolated && e.segs.some((s) => s.kind === 'expr')
    let body = ''
    for (const seg of e.segs) {
      if (seg.kind === 'text') {
        let text = seg.text
          .replace(/\\/g, '\\\\').replace(/"/g, '\\"')
          .replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t')
        if (interp) text = text.replace(/\{/g, '{{').replace(/\}/g, '}}')
        body += text
      } else {
        body += `{Csay运行时.显示(${this.expr(seg.expr)})}`
      }
    }
    return `${interp ? '$' : ''}"${body}"`
  }
}

export function generateCSharp(unit: CompilationUnit, options: CSharpOptions = {}): string {
  return new CSharpGen(unit, options).generate()
}
