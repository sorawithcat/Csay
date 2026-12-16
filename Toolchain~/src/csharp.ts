// Csay → C# 代码生成器（0.3.0 基础子集）。
// 只生成语义检查已经通过的程序；遇到尚未覆盖的构造时明确报错，不生成半截代码。

import { UNITY_PRELUDE_FUNCS, UNITY_PRELUDE_TYPES } from './unity-prelude.ts'
import type { ProjectUnityAliases, UnityAliasMember } from './unity-aliases.ts'
import { unityCalls, unityVectorCalls } from './unity-calls.ts'
import { JSON_READER, JSON_WRITER, UNITY_JSON_STRING } from './unity-json.ts'
import { canQueryInPlace, freshList, iterationSource, isJsonDataField, containerShape } from './stdlib.ts'
import { isYieldCall, lambdaReferences, patternBinding } from './ast.ts'
import { createsHotTasks, HOT_ASYNC_CS } from './hot-async.ts'
import { needsWaitChain, taskWaitRuntime } from './task-waits.ts'
import type { HotTable } from './hot-formulas.ts'
import { planTextLoops } from './text-loops.ts'
import { integerLiteralType, signedMinimum } from './numeric-types.ts'
import { ScopedBindings } from './scoped-bindings.ts'
import { caseBounds, isLiteralCase, selectionGroups } from './selection.ts'
import { substType } from './method-generics.ts'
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
    if ((key === 'name' || key === 'retType' || key === 'methodOwner' || key === 'constOwner') && typeof value === 'string') mapped = csharpIdentifier(value)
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
type Signature = { params: Param[]; ret: TypeRef }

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
  '越界异常': 'IndexOutOfRangeException', '格式异常': 'FormatException', '取消异常': 'OperationCanceledException', '超时异常': 'TimeoutException',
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
  importedDecls?: Decl[]
  /** Unity 入口类名，默认 Csay入口 */
  entryName?: string
  /** Unity 工程内的 .csay 路径，用于将 C# 编译诊断映射回源码。 */
  sourcePath?: string
  /** Unity 工程中的程序集各自拥有一组顶层声明。 */
  unityGlobals?: string
  unityImports?: string[]
  unityUi?: boolean
  unityAliases?: ProjectUnityAliases['types']
  preserveNamespaces?: boolean
  /** 生成供 Unity Player 加载的独立 .NET Standard 模块。 */
  hotEntry?: string
  hotComponent?: string
  hotFrames?: ReadonlySet<string>
  hotTables?: ReadonlyMap<string, HotTable>
}

function isInterface(decl: Decl): boolean {
  return decl.kind === 'interface'
}

/** 组件 DLL 中的类型名直接用于反射和跨版本状态迁移。 */
function flatten(decls: Decl[], out: Decl[], prefix?: string): void {
  for (const d of decls) {
    if (d.kind === 'namespace') flatten(d.decls, out, prefix === undefined ? undefined : prefix + d.name + '.')
    else out.push(prefix ? { ...d, name: prefix + d.name } : d)
  }
}

function qualifiedCSharpType(name: string): string {
  return name.includes('.') ? 'global::' + name : name
}

// 只处理本生成器产生的固定运行时。按完整标识符保留重载、嵌套类型及其传递依赖。
function indexHotRuntime(runtime: string) {
  const header = 'public static class Csay运行时\n{\n'
  const start = runtime.indexOf(header)
  const end = runtime.indexOf('\n}\n', start)
  const decimal = runtime.slice(0, start)
  const random = runtime.slice(end + 3)
  const identifiers = (code: string) => code.match(/[\p{L}_][\p{L}\p{N}_]*/gu) ?? []
  const members = runtime.slice(start + header.length, end).split(/\n(?=    [^\s{}])/).map(code => {
    const signature = code.split(/[\n(;]| =/, 1)[0].replace(/<[^<>]+>$/, '')
    const name = signature.slice(signature.lastIndexOf(' ') + 1)
    return { name, code }
  })
  const graph = new Map<string, Set<string>>()
  for (const { name } of members) graph.set(name, new Set())
  for (const { name, code } of members) {
    const uses = graph.get(name)!
    for (const id of identifiers(code)) {
      if (graph.has(id) || id === 'Csay十进制' || id === '随机运行时') uses.add(id)
    }
  }
  graph.get('打开文件')?.add('CloseHotFiles')
  return (program: string, component: boolean) => {
    const used = new Set(identifiers(program))
    // 中间版本即使不读取任意字段，也要让下次换版能取回数组和列表的区别。
    if (component) used.add('容器形状')
    for (const name of used) {
      const dependencies = graph.get(name)
      if (dependencies) for (const id of dependencies) used.add(id)
    }
    const code = members.filter(m => used.has(m.name)).map(m => m.code)
    if (!used.has('CloseHotFiles')) code.push('    public static void CloseHotFiles() {}')
    return (used.has('Csay十进制') ? decimal : '') + header + code.join('\n') + '\n}\n' +
      (used.has('随机运行时') ? random : '')
  }
}

export class CSharpGen {
  private out: string[] = []
  private emittedAwait = false
  private terminalMain = false
  private waitBodies?: Set<Stmt>
  private waitLink?: string
  private indent = 0
  private unit: CompilationUnit
  private decls: Decl[] = []
  private typeKind = new Map<string, string>()
  private jsonOwners = new Map<string, ClassLike>()
  private typeName = new Map<string, string>()
  private genericTypes = new Set<string>()
  private constFields = new Map<string, Expr>()
  private memberTypes = new Map<string, TypeRef>()
  private readonly topTypes = new ScopedBindings<TypeRef>()
  private localTypes = this.topTypes
  private nextPattern = 0
  private expressionTypes?: WeakMap<Expr, string | null>
  private setterType?: string
  private iterationTypes = new Map<string, string | undefined>()
  private textLoops: ReturnType<typeof planTextLoops>
  private captureAliases = new Map<string, string>()
  private captureSeq = 0
  private snapshotLambda?: Expr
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
  private lastSimple?: { path: string; line: number; end: number }
  private hotEntry: string | undefined
  private hotFrames?: Set<string>
  private hotTables?: Map<string, HotTable>
  private hotComponent: string | undefined
  private hotAsync = false
  private preserveNamespaces: boolean
  private hotUnityMembers?: Set<string>
  private static hotRuntime = new Map<string, ReturnType<typeof indexHotRuntime>>()
  private static hotHelpers = new Map<boolean, { name?: string; code: string }[]>()
  private captured = false
  private fresh = 0
  private emittedLambdas = 0

  private functions = new Map<string, Signature[]>()
  private unityFunctionNames = new Map<string, string>()
  private methods = new Map<string, Map<string, Signature[]>>()
  private importedTypes?: Map<string, ClassLike>
  private importedMethods?: WeakSet<Signature[]>
  private constructors = new Map<string, { owner: ClassLike; signatures: Param[][] }>()
  private structFields = new Map<ClassLike, Extract<Member, { kind: 'field' }>[]>()
  private structDefaults = new Set<ClassLike>()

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
    const asyncBodies: Stmt[] = []
    if (options.hotFrames?.size) this.hotFrames = new Set([...options.hotFrames].map(csharpIdentifier))
    if (options.hotTables?.size) this.hotTables = new Map([...options.hotTables].map(([name, table]) => [csharpIdentifier(name), table]))
    this.hotComponent = options.hotComponent && csharpIdentifier(options.hotComponent)
    this.preserveNamespaces = !!this.hotComponent || !!options.preserveNamespaces
    this.textLoops = planTextLoops(unit, !this.unity && !this.hotEntry)
    if (this.unity && this.hotComponent) this.hotUnityMembers = new Set()
    for (const s of unit.stmts) {
      if (s.kind !== 'localFunc') continue
      if (s.genericInstance) {
        if (this.unity) this.unityFunctionNames.set(s.name, `${this.entryName}__${s.name}`)
      }
      const list = this.functions.get(s.name) ?? []
      list.push(s)
      this.functions.set(s.name, list)
      if (this.hotComponent && s.modifiers?.includes('异步')) this.hotAsync = true
      if (s.modifiers?.includes('异步')) asyncBodies.push(s.body)
    }
    flatten(unit.decls, this.decls, this.preserveNamespaces ? '' : undefined)
    if (options.importedDecls?.length) {
      const imported: Decl[] = []
      flatten(options.importedDecls, imported, this.preserveNamespaces ? '' : undefined)
      for (const d of imported) {
        const name = csharpIdentifier(d.name)
        this.typeKind.set(name, d.kind)
        if (name.includes('.')) this.typeKind.set(qualifiedCSharpType(name), d.kind)
        if (d.kind === 'class') this.jsonOwners.set(name, d)
        if (d.kind === 'struct' || d.kind === 'class' || d.kind === 'interface')
          (this.importedTypes ??= new Map()).set(name, d)
      }
      if (!this.preserveNamespaces) for (const d of options.importedDecls) this.collectNames(d, '')
    }
    for (const d of this.decls) {
      this.typeKind.set(d.name, d.kind)
      if (d.name.includes('.')) this.typeKind.set(qualifiedCSharpType(d.name), d.kind)
      this.typeName.set(d.name, d.name)
      if ((d.kind === 'class' || d.kind === 'struct' || d.kind === 'interface') && (d.typeParams?.length ?? 0) > 0) {
        this.genericTypes.add(d.name)
      }
      if (d.kind === 'class' || d.kind === 'struct' || d.kind === 'interface') {
        if (d.kind !== 'interface') this.jsonOwners.set(d.name, d)
        this.importedTypes?.delete(d.name)
        this.indexSignatures(d, d.name, false)
        for (const m of d.members) {
          if (this.hotComponent && m.kind === 'method' && m.modifiers.includes('异步')) this.hotAsync = true
          if (m.kind === 'method' && m.body && m.modifiers.includes('异步')) asyncBodies.push(m.body)
          if (m.kind === 'field') this.memberTypes.set(m.name, m.type)
          else if (m.kind === 'method' || m.kind === 'ifaceMethod') this.memberTypes.set(m.name, m.ret)
          else if (m.kind === 'prop' || m.kind === 'ifaceProp') this.memberTypes.set(m.name, m.type)
          if (m.kind === 'field' && m.modifiers.includes('常') && m.init !== null) {
            this.constFields.set(d.name + '.' + m.name, m.init)
          }
        }
      }
    }
    const customYield = this.functions.has('让出') || this.memberTypes.has('让出')
    for (const body of asyncBodies) {
      if (needsWaitChain(body, customYield)) (this.waitBodies ??= new Set()).add(body)
    }
    this.hotAsync = !!this.hotComponent && this.decls.some(d => d.name === this.hotComponent && this.isUnityBehaviour(d)) &&
      (this.hotAsync || createsHotTasks(unit))
    if (!this.preserveNamespaces) for (const d of unit.decls) this.collectNames(d, '')
  }

  // 分文件生成时按需加载声明。被引文件可能包含数百个与当前脚本无关的方法。
  private loadImportedType(name: string): void {
    const types = this.importedTypes
    if (!types) return
    const decl = types.get(name)
    if (!decl) return
    types.delete(name)
    this.indexSignatures(decl, name, true)
  }

  private methodSignatures(owner: string, name: string): Signature[] | undefined {
    const imported = this.importedTypes?.get(owner)
    // 只调用一个外部方法时，直接收集它的重载。需要第二个名字时再建立整张索引。
    if (imported) {
      const prior = this.methods.get(owner)
      if (!prior) {
        const group: Signature[] = []
        for (const m of imported.members) {
          if ((m.kind === 'method' || m.kind === 'ifaceMethod') &&
              (m.name === name || (name.includes('λ') && csharpIdentifier(m.name) === name))) {
            group.push(mapCSharpIdentifiers({ params: m.params, ret: m.ret }) as Signature)
          }
        }
        if (!group.length) return
        this.methods.set(owner, new Map([[name, group]]))
        return group
      }
      if (prior.has(name)) return prior.get(name)
    }
    this.loadImportedType(owner)
    const group = this.methods.get(owner)?.get(name)
    if (group && this.importedMethods?.delete(group)) {
      for (let i = 0; i < group.length; i++) {
        const { params, ret } = group[i]
        group[i] = mapCSharpIdentifiers({ params, ret }) as Signature
      }
    }
    return group
  }

  private indexSignatures(d: ClassLike, name: string, imported: boolean): void {
    const methods = new Map<string, Signature[]>()
    const constructors: Param[][] = []
    // 不引 Unity API 的普通组件 DLL 也由 Player 的 C# 8 编译器构建。
    const structure = (this.unity || !!this.hotEntry) && d.kind === 'struct'
    let noArgs = false
    for (const m of d.members) {
      if (m.kind === 'method' || m.kind === 'ifaceMethod') {
        const key = imported ? csharpIdentifier(m.name) : m.name
        const list = methods.get(key) ?? []
        list.push(m)
        if (list.length === 1) {
          methods.set(key, list)
          if (imported) (this.importedMethods ??= new WeakSet()).add(list)
        }
      } else if (m.kind === 'ctor') {
        constructors.push(imported ? mapCSharpIdentifiers(m.params) as Param[] : m.params)
        if (structure && !m.params.length) {
          noArgs = true
          if (m.body.kind !== 'block' || m.body.stmts.length) this.structDefaults.add(d)
        }
      } else if (structure && m.kind === 'field' && m.init && !m.modifiers.includes('静态') && !m.modifiers.includes('常')) {
        const fields = this.structFields.get(d) ?? []
        fields.push(m)
        this.structFields.set(d, fields)
      }
    }
    if (noArgs && this.structFields.has(d)) this.structDefaults.add(d)
    const key = name + '/' + (d.typeParams?.length ?? 0)
    if (constructors.length) this.constructors.set(key, { owner: d, signatures: constructors })
    this.methods.set(name, methods)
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
    }
    this.push('using System.Text.RegularExpressions;')
    if (this.unity) this.push('#if !UNITY_WEBGL || UNITY_EDITOR')
    this.push('using System.Diagnostics;')
    if (this.unity) this.push('#endif')
    this.push('using System.Runtime.InteropServices;')
    if (this.unity && this.hotComponent) {
      this.push('using UnityEngine;')
      this.push('using static 入口;')
    } else if (this.unity) {
      this.push('using UnityEngine;')
      this.push('#if UNITY_6000_0_OR_NEWER || UNITY_7000_0_OR_NEWER')
      this.push('using CsayPhysicsMaterial = UnityEngine.PhysicsMaterial;')
      this.push('using CsayPhysicsMaterialCombine = UnityEngine.PhysicsMaterialCombine;')
      this.push('#else')
      this.push('using CsayPhysicsMaterial = UnityEngine.PhysicMaterial;')
      this.push('using CsayPhysicsMaterialCombine = UnityEngine.PhysicMaterialCombine;')
      this.push('#endif')
    }
    if (!this.unity && this.emitEntryCode && this.functions.size && this.decls.length)
      this.push('using static 入口;')
    if (this.unity && this.emitEntryCode && !this.hotComponent) {
      this.push(`using static ${this.unityGlobals};`)
      for (const imported of this.unityImports) this.push(`using static ${imported};`)
    }
    this.push('')
  }

  generate(): string {
    this.emitImports()
    // 分文件生成时运行时只读预置声明，不能用当前文件有无等待决定是否提供共享类型。
    const shared = this.unity && !this.hotEntry
    if (this.emitRuntimeCode && shared) this.push(taskWaitRuntime(true))
    const runtimeAt = this.out.length
    const runtimeKey = `${!!this.waitBodies}/${this.hotAsync}`
    if (this.emitRuntimeCode) {
      if (!this.hotEntry) this.emitRuntime()
      else {
        // ALC 各自持有文件句柄，只有生成的 C# 文本可跨编译复用。
        if (!CSharpGen.hotRuntime.has(runtimeKey)) {
          const unity = this.unity
          this.unity = false
          const start = this.out.length
          this.emitRuntime()
          CSharpGen.hotRuntime.set(runtimeKey, indexHotRuntime(this.out.splice(start).join('\n')))
          this.unity = unity
        }
        this.out.push('')
      }
    }
    for (const d of this.decls) {
      if (this.skipDecls.has(d.name)) continue
      if (this.hotUnityMembers && !d.sourceFile) this.emitDecl(d)
      else this.withHotSource(d.sourceFile, () => this.emitDecl(d))
    }
    if (this.emitEntryCode) this.emitEntry()
    if (this.hotAsync) this.push(HOT_ASYNC_CS)
    if (this.emitRuntimeCode && !shared && this.waitBodies) this.push(taskWaitRuntime(false, !this.unity && !this.hotEntry))
    if (this.emitRuntimeCode && this.hotUnityMembers?.size) this.emitHotUnityHelpers(this.hotUnityMembers)
    if (this.emitRuntimeCode && this.hotEntry)
      this.out[runtimeAt] = CSharpGen.hotRuntime.get(runtimeKey)!(this.out.slice(runtimeAt + 1).join('\n'), !!this.hotComponent)
    return this.out.join('\n') + '\n'
  }

  private emitHotUnityHelpers(used: Set<string>): void {
    if (used.has('设更新模式')) used.add('固定动画更新')
    let parts = CSharpGen.hotHelpers.get(this.unityUi)
    if (!parts) {
      // 只按本生成器输出的顶层成员切分，保留同名重载与包围它们的版本指令。
      const start = this.out.length
      this.emitUnityHelpers()
      const lines = this.out.splice(start)
      parts = []
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        const method = /^    public static [^(]+ ([^ (]+)\(/.exec(line)
        if (method) {
          const first = i
          if (lines[i + 1] === '    {') {
            while (i < lines.length && lines[i] !== '    }') i++
          }
          parts.push({ name: method[1], code: lines.slice(first, i + 1).join('\n') })
        } else if (line.startsWith('    public const AnimatorUpdateMode ')) {
          parts.push({ name: '固定动画更新', code: line })
        } else if (line.startsWith('    private static ')) {
          parts.push({ name: '取实例ID', code: line })
        } else parts.push({ code: line })
      }
      CSharpGen.hotHelpers.set(this.unityUi, parts)
    }
    for (const part of parts) if (!part.name || used.has(part.name)) this.out.push(part.code)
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
    // MonoScript 通过短文件名寻找组件。普通同名类可以共享全局脚本。
    const scripts = new Map<string, Decl>()
    for (const decl of declarations) {
      if (decl.kind !== 'class') continue
      const key = decl.name.slice(decl.name.lastIndexOf('.') + 1).toLowerCase()
      const previous = scripts.get(key)
      if (previous && !this.preserveNamespaces)
        throw new CSharpUnsupported(`Unity 输出文件名冲突：「${decl.name}」`)
      if (previous && this.isUnityBehaviour(previous) && this.isUnityBehaviour(decl))
        throw new CSharpUnsupported(`「${previous.name}」和「${decl.name}」需要相同的组件文件名，请将两个组件分别放在不同文件夹的 .csay 文件中。`)
      if (!previous || this.isUnityBehaviour(decl)) scripts.set(key, decl)
    }
    const separate = new Set(scripts.values())
    for (const decl of separate) emitFile(decl.name.slice(decl.name.lastIndexOf('.') + 1), () => this.emitDecl(decl))
    emitFile('Csay全局', () => {
      for (const decl of declarations) {
        if (!separate.has(decl)) this.emitDecl(decl)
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
    if (!this.sourcePath || this.captured || line <= 0) return
    // 相邻方法之间没有生成代码时，下一条映射直接覆盖上一条。
    if (this.hotEntry && this.out.at(-1)?.trimStart() === '#line default') this.out.pop()
    this.push(`#line ${line} "${this.sourcePath}"`)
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

  private isDelegateType(t: string | null | undefined): boolean {
    const name = (t ?? '').replace(/^委托:/, '')
    return this.typeKind.get(name) === 'delegate' || /^global::System\.(?:Action|Func)(?:<|$)/.test(name)
  }

  private isInterfaceType(t: string | null | undefined): boolean {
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
    const name = this.typeName.get(t.name) ?? (this.preserveNamespaces ? t.name : t.name.split('.').pop() ?? t.name)
    if (name === '任务' && !this.typeKind.has(name))
      return 'global::System.Threading.Tasks.Task' + (t.typeArgs.length ? '<' + this.resolveType(t.typeArgs[0]) + '>' : '')
    if (name === '取消源' && !this.typeKind.has(name)) return 'global::System.Threading.CancellationTokenSource'
    const signature = builtinCallable(t, this.typeKind.has(name))
    if (signature) {
      const invalid = callableTypeError(signature)
      if (invalid) throw new CSharpUnsupported(invalid)
      const args = signature.params.map((p) => this.resolveType(p))
      if (signature.kind === 'Func') args.push(this.resolveType(signature.ret))
      return `global::System.${signature.kind}${args.length ? '<' + args.join(', ') + '>' : ''}`
    }
    if (this.hotUnityMembers && name === '物理材质') return 'UnityEngine.PhysicsMaterial'
    if (this.hotUnityMembers && name === '摩擦组合') return 'UnityEngine.PhysicsMaterialCombine'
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
    return `${qualifiedCSharpType(name)}${args}`
  }

  private typeParams(d: ClassLike, bases: string): string {
    const ps = d.typeParams ?? []
    if (ps.length === 0) return bases
    let out = `<${ps.join(', ')}>${bases}`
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
    this.captureAliases.delete(name)
    if (this.localTypes.get(name) === type) return
    this.localTypes.set(name, type)
    this.expressionTypes = undefined
  }

  private withLocals(emit: () => void): void {
    const outer = this.localTypes
    const aliases = this.captureAliases
    if (aliases.size) this.captureAliases = new Map(aliases)
    this.localTypes = outer.child()
    try {
      emit()
    } finally {
      this.localTypes = outer
      this.captureAliases = aliases
      this.expressionTypes = undefined
    }
  }

  private decimalValue(value: string, type?: string): string {
    if (type === 'Csay十进制') return value
    if (type === 'double' || type === 'float') return `Csay十进制.从双精度(${value})`
    return `Csay十进制.从长((${type === 'ulong' ? 'ulong' : 'long'})(${value}))`
  }

  private castForTarget(expr: Expr, value: string, type?: string): string {
    if (!type) return value
    if (type === 'float') return `(float)(${value})`
    if (type === 'long' || type === 'int') {
      const source = this.exprType(expr)
      if (source !== 'ulong' && !(type === 'int' && (source === 'long' || source === 'uint'))) return value
    } else if (!ASSIGN_CASTS.has(type)) return value
    return `unchecked((${type})(${value}))`
  }

  private arg(a: Expr, expected?: string, rendered?: string): string {
    if (a.kind === 'named') return `${a.name}: ${this.arg(a.value, expected)}`
    if (a.kind === 'byref') return `${a.mode === 'ref' ? 'ref' : 'out'} ${this.expr(a.expr)}`
    const value = rendered === undefined || a.kind === 'int' || a.kind === 'float' || a.kind === 'array'
      ? this.expr(a, expected) : rendered
    if (expected === 'Csay十进制') {
      if (a.kind === 'float' || a.kind === 'int') return value
      return this.decimalValue(value, this.exprType(a))
    }
    return this.castForTarget(a, value, expected)
  }

  private constructorArgs(type: TypeRef | undefined, source: Expr[], overload?: number): string[] {
    if (type?.kind !== 'named') return source.map(a => this.arg(a))
    const name = this.typeName.get(type.name) ?? type.name
    this.loadImportedType(name)
    const group = this.constructors.get(name + '/' + type.typeArgs.length)
    const params = group?.signatures[overload ?? 0]
    if (!group || !params) return source.map(a => this.arg(a))
    if (!params.length && this.structDefaults.has(group.owner))
      return [`default(${this.resolveType(type)}.λ无参)`]
    // C# 的 new 结构() 可能绕过带默认值的构造器。显式传值才能执行 Csay 选中的初始化逻辑。
    if (!source.length && group.owner.kind === 'struct' && params.every(p => p.def !== null))
      source = params.map(p => p.def!)
    const names = group.owner.typeParams
    const env = names?.length && names.length === type.typeArgs.length
      ? new Map(names.map((name, i) => [name, type.typeArgs[i]])) : undefined
    return this.signatureArgs(source, params, overload !== undefined, env)
  }

  private signatureArgs(source: Expr[], params: Param[], overloaded: boolean, env?: Map<string, TypeRef>): string[] {
    // 多个候选都允许省略实参时，C# 自行重选可能产生 CS0121。展开选中签名的默认值。
    const supplied = overloaded && source.length < params.length ? new Set<Param>() : undefined
    const args = source.map((a, i) => {
      const p = a.kind === 'named' ? params.find(p => p.name === a.name)! : params[i]
      supplied?.add(p)
      const value = a.kind === 'named' ? a.value : a
      const prefix = a.kind === 'named' ? a.name + ': ' : ''
      if (value.kind === 'byref') return prefix + this.arg(value)
      const expected = this.resolveType(env ? substType(p.type, env) : p.type)
      const rendered = this.arg(value, expected)
      return prefix + (overloaded ? `(${expected})(${rendered})` : rendered)
    })
    // 保留显式实参的求值顺序，命名实参后只能追加带名称的默认值。
    if (supplied) for (const p of params) {
      if (supplied.has(p)) continue
      const expected = this.resolveType(env ? substType(p.type, env) : p.type)
      args.push(`${p.name}: (${expected})(${this.arg(p.def!, expected)})`)
    }
    return args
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
      if (UNITY_LIFECYCLE[m.name] === undefined) return false
      const result = this.resolveType(m.ret)
      if (result !== 'void' && !(m.modifiers.includes('异步') && result === 'global::System.Threading.Tasks.Task')) return false
      if (m.params.length === 0) return true
      if (!UNITY_COLLISION_LIFECYCLE.has(m.name) || m.params.length !== 1) return false
      const t = this.resolveType(m.params[0].type)
      return t === 'Collision' || t === 'Collider'
    })
  }

  private emitDecl(d: Decl): void {
    const dot = d.name.lastIndexOf('.')
    if (dot < 0) return this.emitType(d, d.name)
    this.open('namespace ' + d.name.slice(0, dot))
    this.emitType(d, d.name.slice(dot + 1))
    this.close()
  }

  private emitType(d: Decl, shortName: string): void {
    this.sourceLine(d.line)
    if (this.unity && (Object.hasOwn(UNITY_TYPES, d.name) || Object.hasOwn(UNITY_ENUM_MEMBERS, d.name))) return
    if (d.kind === 'enum') {
      this.push(`${this.typeModifiers(d.modifiers)}enum ${shortName}`)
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
      this.withLocals(() => this.push(`${this.typeModifiers(d.modifiers)}delegate ${this.resolveType(d.ret)} ${shortName}(${this.params(d.params)});`))
      this.push('')
      return
    }
    if (d.kind === 'namespace') return
    const kw = d.kind === 'class' ? 'class' : d.kind === 'struct' ? 'struct' : 'interface'
    const behaviour = this.isUnityBehaviour(d)
    let bases = behaviour && d.bases.length === 0 ? ' : MonoBehaviour' : this.baseList(d)
    const data = !behaviour && d.kind !== 'interface' && !d.modifiers.includes('静态') &&
      !(this.unity && UNITY_PRELUDE_TYPES.has(d.name))
    if (data) bases += (bases ? ', ' : ' : ') + 'global::Csay运行时.IJSON对象'
    const sealed = d.kind === 'class' && d.modifiers.includes('密封') ? 'sealed ' : ''
    this.open(`${this.typeModifiers(d.modifiers)}${sealed}${kw} ${shortName}${this.typeParams(d, bases)}`)
    // C# 8 的结构不能声明无参构造器或实例字段初值。空结构沿用零初始化，
    // 需要执行初始化时用专用参数明确选中构造器，保留对象初始化器的执行顺序。
    if (this.structDefaults.has(d)) this.push('public readonly struct λ无参 { }')
    const fields = this.structFields.get(d)
    if (fields) {
      this.push('private readonly struct λ字段 { }')
      this.open(`private ${shortName}(λ字段 λ) : this()`)
      for (const field of fields) {
        this.sourceLine(field.line)
        const value = this.hotComponent ? `λ初值λ${field.name}()` : this.initText(field.init!, this.resolveType(field.type))
        this.push(`this.${field.name} = ${value};`)
      }
      this.close()
    }
    if (data) this.emitJsonFields(d)
    if (d.kind === 'class' && !d.modifiers.includes('静态')) {
      const inherited = d.bases.some(b => b.kind === 'named' && this.typeKind.get(b.name) === 'class' &&
        !this.skipDecls.has(this.typeName.get(b.name) ?? b.name) && !(this.unity && UNITY_PRELUDE_TYPES.has(b.name)))
      if (!inherited) {
        let result = '__Csay副本'
        while (d.typeParams?.includes(result)) result += '_'
        this.push(`public ${result} __Csay克隆<${result}>() where ${result} : class => (${result})MemberwiseClone();`)
      }
    }
    for (const m of d.members) this.withLocals(() => this.emitMember(m, d, behaviour))
    if (behaviour && this.hotComponent === d.name) this.emitHotAttachment(d)
    this.close()
    this.push('')
  }

  // 显式接口不占用用户的成员名，也不需要在 Player 中反射查找字段。
  private emitJsonFields(owner: ClassLike): void {
    this.open('void global::Csay运行时.IJSON对象.写字段(ref global::Csay运行时.JSON字段 __字段)')
    const seen = new Set<string>()
    const owners = new Set<ClassLike>()
    let current: ClassLike | undefined = owner
    while (current && !owners.has(current)) {
      owners.add(current)
      for (const field of current.members) {
        if (field.kind === 'ctor') continue
        const name = csharpIdentifier(field.name)
        // 派生类的私有字段或属性也能遮住基类字段，不能借基类的可见性读出它们。
        if (seen.has(name)) continue
        seen.add(name)
        if (field.kind !== 'field' || !field.modifiers.includes('公开') ||
            field.modifiers.includes('静态') || field.modifiers.includes('常')) continue
        if (!isJsonDataField(field.type, name => this.typeKind.get(this.typeName.get(name) ?? name))) continue
        const key = name.replace(/λ([0-9a-f]+)λ/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
        const value = field.type.kind === 'named' && field.type.name === '文本' ? `this.${name} ?? ""` : `this.${name}`
        const method = field.type.kind === 'array' ? '添加数组' : '添加'
        this.push(`__字段.${method}(${JSON.stringify(key)}, ${value});`)
      }
      const bases: TypeRef[] = current.bases
      current = undefined
      for (const base of bases) {
        if (base.kind !== 'named') continue
        const name = csharpIdentifier(base.name)
        const qualified = this.typeName.get(name) ?? (this.preserveNamespaces ? name : name.split('.').pop()!)
        current = this.jsonOwners.get(qualified)
        if (current) break
      }
    }
    this.close()
  }

  private hotInvocation(call: string, async: boolean): string {
    if (!this.hotAsync) return `${async ? 'await ' : ''}${call};`
    if (!async) return `using (__Csay工作.Enter()) ${call};`
    // 绑定只覆盖同步入口。跨 await 持有线程变量会把同一帧的其他调用也归到这个实例。
    return `global::System.Threading.Tasks.Task __Csay回调; using (__Csay工作.Enter()) __Csay回调 = ${call}; await __Csay回调;`
  }

  private emitHotAttachment(d: ClassLike): void {
    // 生成的挂载逻辑不沿用最后一条用户语句的行号。回调入口单独映射到方法声明。
    if (this.sourcePath) this.push('#line default')
    const componentType = qualifiedCSharpType(d.name)
    if (this.hotAsync) {
      this.push('[global::System.NonSerialized] private readonly global::__Csay调度.Scope __Csay工作 = new global::__Csay调度.Scope();')
      this.push(`public static void __Csay暂停任务(MonoBehaviour target, bool pause) => ((${componentType})target).__Csay工作.Pause(pause);`)
      this.push(`public static void __Csay结束任务(MonoBehaviour target) => ((${componentType})target).__Csay工作.Stop();`)
    }
    // AddComponent 在活跃对象上同步唤醒。先停住候选实例，迁移后才接收生命周期消息。
    this.push('[global::System.ThreadStatic] private static bool __Csay换版中;')
    this.push('[global::System.ThreadStatic] private static global::System.Action<global::System.Exception> __Csay挂载中;')
    this.push('private bool __Csay已唤醒, __Csay已启动;')
    this.push('[global::System.NonSerialized] private bool __Csay暂缓;')
    this.open('public void __Csay暂缓唤醒(bool pause)')
    this.push('__Csay暂缓 = pause;')
    this.push('if (!pause && didAwake && !__Csay已唤醒) Awake();')
    this.close()
    this.push('[global::System.NonSerialized] private global::System.Action<global::System.Exception> __Csay确认;')
    this.push('[global::System.NonSerialized] private int __Csay待验证;')
    const handler = (name: string, frame = false) => d.members.find((m): m is Extract<Member, {kind: 'method'}> =>
      m.kind === 'method' && m.name === name && !m.modifiers.includes('静态') && (frame || !m.params.length))
    const destroy = handler('销毁')
    const trackFirstMount = destroy || handler('唤醒')
    if (trackFirstMount) this.push('[global::System.NonSerialized] private bool __Csay初次挂载;')
    const callbacks = ['唤醒', '启用', '启动', '更新', '固定更新', '晚更新']
    const asyncFrame = callbacks.some(name => handler(name, true)?.modifiers.includes('异步'))
    if (asyncFrame) this.push('[global::System.NonSerialized] private int __Csay验证中;')
    let pending = 0
    for (const [index, name] of callbacks.entries()) {
      const frame = index >= 3
      const method = handler(name, frame)
      if (!method && name !== '唤醒' && name !== '启动') continue
      const async = !!method?.modifiers.includes('异步')
      const args = method?.params.length ?? 0
      if (method && (this.resolveType(method.ret) !== (async ? 'global::System.Threading.Tasks.Task' : 'void') ||
          (args > 0 && (async || args !== 1 || this.resolveType(method.params[0].type) !== 'float'))))
        throw new CSharpUnsupported(`「${name}」应为无返回值的实例方法${frame ? '，可接收一个浮点数时间参数' : ''}。`)
      const delta = name === '固定更新' ? 'fixedDeltaTime' : 'deltaTime'
      const bit = 1 << index
      pending |= bit
      this.open(`private ${async ? 'async ' : ''}void ${UNITY_LIFECYCLE[name]}()`)
      if (name === '唤醒') {
        this.push('if (__Csay换版中) { enabled = false; return; }')
        this.push('if (__Csay挂载中 != null) __Csay开始挂载();')
        this.push('if (__Csay暂缓) return;')
      }
      if (name === '唤醒' || name === '启动') {
        this.push(`if (__Csay已${name}) { __Csay通过(${bit}); return; }`)
        this.push(`__Csay已${name} = true;`)
      }
      if (method) {
        if (async) {
          // 同一异步回调可能重叠，后一次提前结束不能代替第一次通过验证。
          this.push(`bool first = (__Csay待验证 & ${bit}) != 0 && (__Csay验证中 & ${bit}) == 0;`)
          this.push(`if (first) __Csay验证中 |= ${bit};`)
        }
        this.sourceLine(method.line)
        const call = `${name}(${args ? 'UnityEngine.Time.' + delta : ''})`
        this.push(`try { ${this.hotInvocation(call, async)} }`)
        if (this.sourcePath) this.push('#line default')
        this.open('catch (global::System.Exception error)')
        if (this.hotAsync) this.push('if (__Csay工作.Stopped) { if (error is global::__Csay调度.Scope.Retired) return; throw; }')
        this.push('if (__Csay确认 == null) throw;')
        this.push('var notify = __Csay确认; __Csay确认 = null;')
        if (destroy) this.push('__Csay待提交 = true;')
        if (name === '唤醒') this.push('if (__Csay初次挂载) enabled = false;')
        this.push('notify(error); return;')
        this.close()
        if (this.hotAsync && async) this.push('if (__Csay工作.Stopped) return;')
      }
      this.push(`${async ? 'if (first) ' : ''}__Csay通过(${bit});`)
      this.close()
    }
    // 活跃对象在 AddComponent 内执行 Awake，未激活对象则在返回后直接登记。
    this.open('private void __Csay开始挂载()')
    this.push('__Csay确认 = __Csay挂载中; __Csay挂载中 = null;')
    this.push(`__Csay待验证 = ${pending};`)
    if (trackFirstMount) this.push('__Csay初次挂载 = true;')
    this.close()
    this.open('public static MonoBehaviour __Csay挂载(UnityEngine.GameObject target, global::System.Action<global::System.Exception> confirm)')
    this.push('var outer = __Csay挂载中; __Csay挂载中 = confirm;')
    this.open('try')
    this.push(`var component = (${componentType})target.AddComponent(typeof(${componentType}));`)
    this.push('if (component != null && __Csay挂载中 != null) component.__Csay开始挂载();')
    this.push('return component;')
    this.close()
    this.push('finally { __Csay挂载中 = outer; }')
    this.close()
    this.open('private void __Csay通过(int bit)')
    this.push('if (__Csay确认 == null || (__Csay待验证 &= ~bit) != 0) return;')
    this.push('var notify = __Csay确认; __Csay确认 = null; notify(null);')
    this.close()
    if (destroy) {
      this.push('[global::System.NonSerialized] private bool __Csay待提交;')
      const async = destroy.modifiers.includes('异步')
      this.sourceLine(destroy.line)
      const stop = this.hotAsync ? '__Csay工作.Stop(); ' : ''
      this.push(`private ${async ? 'async ' : ''}void OnDestroy() { ${stop}if (!__Csay待提交 && !__Csay暂缓 && (__Csay初次挂载 || __Csay确认 == null)) ${async ? 'await ' : ''}销毁(); }`)
      if (this.sourcePath) this.push('#line default')
    } else if (this.hotAsync) this.push('private void OnDestroy() => __Csay工作.Stop();')
    const reload = handler('重载后')
    if (reload?.kind === 'method' && (reload.modifiers.includes('异步') || this.resolveType(reload.ret) !== 'void'))
      throw new CSharpUnsupported('「重载后」必须是同步、无返回值的实例方法。')
    this.open('public static MonoBehaviour __Csay换版(MonoBehaviour previous, global::System.Action<MonoBehaviour> migrate, global::System.Action<global::System.Exception> confirm)')
    this.push(`${componentType} next;`)
    this.push('__Csay换版中 = true;')
    this.push(`try { next = (${componentType})previous.gameObject.AddComponent(typeof(${componentType})); }`)
    this.push('finally { __Csay换版中 = false; }')
    this.push('if (next == null) throw new global::System.InvalidOperationException("Unity 未能创建新版组件。");')
    if (destroy) this.push('next.__Csay待提交 = true;')
    this.open('try')
    this.push('next.enabled = false;')
    this.push('migrate(next);')
    this.push('next.__Csay已唤醒 |= previous.didAwake;')
    this.push('next.__Csay已启动 |= previous.didStart;')
    if (reload) {
      this.sourceLine(reload.line)
      this.push(this.hotAsync ? 'using (next.__Csay工作.Enter()) next.重载后();' : 'next.重载后();')
      if (this.sourcePath) this.push('#line default')
    }
    if (destroy) this.push('next.__Csay待提交 = false;')
    this.push(`next.__Csay待验证 = next.didAwake ? ${pending & ~1} : ${pending};`)
    this.push('next.__Csay确认 = confirm;')
    this.push('return next;')
    this.close()
    this.push(`catch { ${this.hotAsync ? 'next.__Csay工作.Stop(); ' : ''}UnityEngine.Object.Destroy(next); throw; }`)
    this.close()
  }

  // 首次挂起后才能拿到返回的 Task。单独生成内部异步方法，保留原签名和结构体的 this。
  private emitWaitBody(mods: string, result: string, name: string, params: Param[], parameters: string,
    body: Stmt, innerMods: string): void {
    const link = this.next('λ等待')
    const inner = this.next(name + 'λ执行')
    const type = 'global::__Csay任务.等待链'
    this.open(`${mods}${result} ${name}(${parameters})`)
    this.push(`var ${link} = new ${type}();`)
    this.push(`return ${link}.绑定(${inner}(${[link, ...params.map(p => p.name)].join(', ')}));`)
    this.close()
    this.push(`${innerMods}async ${result} ${inner}(${type} ${link}${parameters ? ', ' + parameters : ''})`)
    const outer = this.waitLink
    this.waitLink = link
    try { this.emitStmt(body) }
    finally { this.waitLink = outer }
  }

  private emitMember(m: Member, owner: ClassLike, behaviour: boolean): void {
    this.sourceLine(m.line)
    const iface = isInterface(owner)
    if (m.kind === 'field') {
      if (m.init === null && m.modifiers.includes('常')) {
        throw new CSharpUnsupported(`常字段「${m.name}」缺少初始值`)
      }
      const mods = iface ? '' : this.memberModifiers(m, true)
      const type = this.resolveType(m.type)
      const instance = !m.modifiers.includes('静态') && !m.modifiers.includes('常')
      const inConstructor = instance && this.structFields.has(owner)
      let value = m.init === null || (inConstructor && !this.hotComponent) ? null : this.initText(m.init, type)
      // 嵌套状态换版时只执行缺失字段的初值，不能重跑业务构造函数。
      if (this.hotComponent && !behaviour && instance && value !== null) {
        const factory = 'λ初值λ' + m.name
        this.push(`private static ${type} ${factory}() => ${value};`)
        value = inConstructor ? null : factory + '()'
      }
      const runtimeOnly = m.type.kind === 'named' && ['任务', '取消源'].includes(m.type.name) && !this.typeKind.has(m.type.name)
      if (behaviour && !runtimeOnly && !m.modifiers.includes('公开') && !m.modifiers.includes('静态') &&
          !m.modifiers.includes('常') && !m.modifiers.includes('只读')) {
        this.push('[SerializeField]')
      }
      if (this.hotComponent && instance) {
        const shape = containerShape(m.type)
        if (shape) this.push(`[global::入口.CsayContainerShapeAttribute("${shape}")]`)
      }
      this.push(`${mods}${type} ${m.name}${value === null ? '' : ' = ' + value};`)
      return
    }
    if (m.kind === 'method') {
      const mods = iface ? '' : this.memberModifiers(m, false)
      const asyncMethod = m.modifiers.includes('异步') && m.body !== null
      const result = this.resolveType(m.ret)
      const isLifecycle = behaviour && !m.modifiers.includes('静态') &&
        (result === 'void' || (asyncMethod && result === 'global::System.Threading.Tasks.Task')) &&
        UNITY_LIFECYCLE[m.name] !== undefined &&
        (m.params.length === 0 || (UNITY_COLLISION_LIFECYCLE.has(m.name) && m.params.length === 1))
      const wrapped = isLifecycle && this.hotComponent === owner.name &&
        ['唤醒', '启用', '启动', '更新', '固定更新', '晚更新', '销毁'].includes(m.name)
      const scoped = isLifecycle && this.hotAsync && this.hotComponent === owner.name &&
        (UNITY_COLLISION_LIFECYCLE.has(m.name) || m.name === '禁用')
      const methodName = isLifecycle && !asyncMethod && !wrapped && !scoped ? UNITY_LIFECYCLE[m.name] : m.name
      const parameters = this.params(m.params)
      if (isLifecycle && !wrapped && (asyncMethod || scoped)) {
        const args = m.params.map(p => p.name).join(', ')
        const head = `private ${asyncMethod ? 'async ' : ''}void ${UNITY_LIFECYCLE[m.name]}(${parameters})`
        const call = `${m.name}(${args})`
        if (scoped) {
          this.open(head)
          if (m.name !== '禁用') this.push('if (__Csay工作.Suspended) return;')
          this.push(`try { ${this.hotInvocation(call, asyncMethod)} } catch (global::__Csay调度.Scope.Retired) { }`)
          this.close()
        } else this.push(`${head} => await ${call};`)
      }
      if (m.body && this.waitBodies?.has(m.body)) {
        return this.emitWaitBody(mods, result, methodName, m.params, parameters, m.body,
          m.modifiers.includes('静态') ? 'private static ' : 'private ')
      }
      const head = `${mods}${asyncMethod ? 'async ' : ''}${result} ${methodName}(${parameters})`
      if (m.exprBody !== undefined && m.exprBody !== null) {
        const expr = m.exprBody.kind === 'unary' && m.exprBody.op === '等待' ? this.exprStmt(m.exprBody) : this.expr(m.exprBody)
        this.push(`${head} => ${this.castForTarget(m.exprBody, expr, result)};`)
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
      const parameters = !m.params.length && this.structDefaults.has(owner) ? 'λ无参 λ' : this.params(m.params)
      const base = owner.bases.find(b => b.kind === 'named' && this.typeKind.get(b.name) !== 'interface')
      let initializer = m.baseArgs === null && m.baseOverload === undefined ? ''
        : ` : base(${this.constructorArgs(base, m.baseArgs ?? [], m.baseOverload).join(', ')})`
      if ((this.unity || this.hotEntry) && owner.kind === 'struct') {
        if (!m.params.length && !this.structDefaults.has(owner)) return
        initializer = this.structFields.has(owner) ? ' : this(default(λ字段))' : ' : this()'
      }
      this.push(`${mods}${m.name}(${parameters})${initializer}`)
      this.emitStmt(m.body)
      return
    }
    if (m.kind === 'prop') {
      const mods = iface ? '' : this.memberModifiers(m, false)
      const type = this.resolveType(m.type)
      if (m.exprBody !== undefined && m.exprBody !== null) {
        this.push(`${mods}${type} ${m.name} => ${this.castForTarget(m.exprBody, this.expr(m.exprBody), type)};`)
        return
      }
      this.push(`${mods}${type} ${m.name}`)
      this.push('{')
      this.indent++
      for (const a of m.accessors) {
        this.push(`${a.kind}${iface ? ';' : ''}`)
        if (!iface) {
          this.indent++
          this.setterType = a.kind === 'set' ? type : undefined
          this.emitStmt(a.body)
          this.setterType = undefined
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
    this.push('public static Csay十进制 从长(ulong v) => new Csay十进制((decimal)v, true);')
    this.push('public static Csay十进制 从双精度(double v) => new Csay十进制((decimal)v, false);')
    this.push('public static implicit operator Csay十进制(long v) => 从长(v);')
    this.push('public static implicit operator Csay十进制(ulong v) => 从长(v);')
    this.push('public static explicit operator ulong(Csay十进制 v) => v.值 < 0 ? unchecked(0UL - (ulong)(-v.值)) : (ulong)v.值;')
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


  private emitTerminalTimer(): void {
    const threading = 'global::System.Threading'
    const task = threading + '.Tasks.Task'
    // Task.Delay 的取消通知可延至线程池。终端的组合状态要在请求取消返回前更新。
    this.open('private sealed class 终端计时 : global::System.IDisposable')
    this.push(`private readonly ${threading}.Timer timer;`)
    this.push(`private readonly ${threading}.CancellationToken token;`)
    this.push(`private readonly ${threading}.CancellationTokenRegistration registration;`)
    this.push(`private readonly ${task}CompletionSource<bool> signal = new ${task}CompletionSource<bool>();`)
    this.push(`public ${task} 结果 => signal.Task;`)
    this.push(`public ${threading}.CancellationToken 令牌 => token;`)
    this.open(`public 终端计时(int ms, ${threading}.CancellationTokenSource source)`)
    this.push('token = source?.Token ?? default;')
    this.push('if (token.CanBeCanceled) registration = token.Register(state => ((终端计时)state).取消(), this);')
    this.push('if (signal.Task.IsCompleted) return;')
    this.push('if (ms == 0) { signal.TrySetResult(true); return; }')
    this.push(`timer = new ${threading}.Timer(state => ((终端计时)state).到期(), this, ms, -1);`)
    // 构造期间外部线程也可取消，回调当时可能尚未看到 timer 字段。
    this.push('if (signal.Task.IsCompleted) timer.Dispose();')
    this.close()
    this.push('private void 取消() { if (signal.TrySetCanceled(token)) timer?.Dispose(); }')
    this.push('private void 到期() { if (signal.TrySetResult(true)) Dispose(); }')
    this.open('public void Dispose()')
    this.push('timer?.Dispose();')
    this.push('registration.Dispose();')
    this.close()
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
    // 保留 C# 调用方看到的原对象。只有装箱时可能丢失类型区别的容器需要登记。
    this.push('private static readonly global::System.Runtime.CompilerServices.ConditionalWeakTable<object, string> 容器形状 = new global::System.Runtime.CompilerServices.ConditionalWeakTable<object, string>();')
    // 隔离捕获 shape 的闭包，重复装箱命中时不创建闭包对象。
    this.push('private static void 登记容器(object value, string shape) => 容器形状.GetValue(value, _ => shape);')
    this.open('public static T 记容器<T>(T value, string shape) where T : class')
    this.push('if (value != null && !容器形状.TryGetValue(value, out _)) 登记容器(value, shape);')
    this.push('return value;')
    this.close()
    this.open('public static bool 匹配容器<T>(object value, string shape, out T result) where T : class')
    this.push('if (value is T item && (容器形状.TryGetValue(value, out var stored) ? stored : "") == shape) { result = item; return true; }')
    this.push('result = null;')
    this.push('return false;')
    this.close()
    this.open('public static T 取容器<T>(object value, string shape) where T : class')
    this.push('if (value == null) return null;')
    this.push('if (匹配容器<T>(value, shape, out var result)) return result;')
    this.push('throw new InvalidCastException("任意中的值与目标容器类型不匹配");')
    this.close()
    const terminal = !this.unity && !this.hotEntry
    const trackGroups = this.unity || !!this.waitBodies
    this.open('public static global::System.Threading.Tasks.Task 延时(long ms, global::System.Threading.CancellationTokenSource source = null)')
    this.push('if (ms < 0 || ms > int.MaxValue) throw new ArgumentException("延时毫秒数超出范围");')
    if (terminal) this.push('if (source != null && ms > 0 && !source.IsCancellationRequested) return new 终端计时((int)ms, source).结果;')
    this.push('return global::System.Threading.Tasks.Task.Delay((int)ms, source?.Token ?? default);')
    this.close()
    this.open('public static async global::System.Threading.Tasks.Task 让出()')
    this.push('await global::System.Threading.Tasks.Task.Yield();')
    this.close()
    const task = 'global::System.Threading.Tasks.Task'
    const cancellation = 'global::System.Threading.CancellationTokenSource'
    this.open(`public static void 请求取消(${cancellation} source)`)
    this.push('if (source == null) throw new InvalidOperationException("取消源为空");')
    if (terminal) {
      // Cancel 可以在调用栈上触发回调，先让已经挂起的等待方回到自己的队列。
      this.push('var context = global::System.Threading.SynchronizationContext.Current;')
      this.push('global::System.Threading.SynchronizationContext.SetSynchronizationContext(null);')
      this.push('try { source.Cancel(); }')
      this.push('finally { global::System.Threading.SynchronizationContext.SetSynchronizationContext(context); }')
    } else this.push('source.Cancel();')
    this.close()
    if (terminal) {
      this.emitTerminalTimer()
      // 只同步传递运行时内部的完成通知。用户等待仍由终端队列调度。
      this.open('private readonly struct 组合通知 : global::System.Runtime.CompilerServices.INotifyCompletion')
      this.push(`private readonly ${task} input;`)
      this.push(`public 组合通知(${task} input) { this.input = input; }`)
      this.push('public 组合通知 GetAwaiter() => this;')
      this.push('public bool IsCompleted => input.IsCompleted;')
      this.push('public void GetResult() => input.GetAwaiter().GetResult();')
      // ExecuteSynchronously 在调用栈过深时会改用线程池。只在嵌套通知时入队，
      // 最外层完成前排空，用户代码仍留在原来的同步上下文中。
      this.push('[global::System.ThreadStatic] private static bool running;')
      const queue = `Queue<(${task} source, object target)>`
      this.push(`[global::System.ThreadStatic] private static ${queue} pending;`)
      this.open(`private static void 完成(${task} source, object target)`)
      this.open(`if (target is ${task}CompletionSource signal)`)
      this.push('signal.SetFromTask(source);')
      if (trackGroups) this.push('if (signal.Task.AsyncState is global::__Csay任务.等待链.单项 state) state.Link = null;')
      this.close()
      this.push('else ((global::System.Action)target)();')
      this.close()
      this.open(`private static void 传递(${task} source, object target)`)
      this.open('if (running)')
      this.push(`(pending ??= new ${queue}()).Enqueue((source, target));`)
      this.push('return;')
      this.close()
      this.push('running = true;')
      this.open('try')
      this.push('完成(source, target);')
      this.open('while (pending != null && pending.Count != 0)')
      this.push('var next = pending.Dequeue();')
      this.push('完成(next.source, next.target);')
      this.close()
      this.close()
      this.push('finally { running = false; pending = null; }')
      this.close()
      this.push(`private static readonly global::System.Action<${task}, object> deliver = 传递;`)
      this.push('private void 订阅(object target) => input.ContinueWith(deliver, target,')
      this.push(`    global::System.Threading.CancellationToken.None, ${task}ContinuationOptions.ExecuteSynchronously, ${task}Scheduler.Default);`)
      this.push('public void OnCompleted(global::System.Action step) => 订阅(step);')
      this.open(`public ${task} 转交(object state)`)
      this.push(`var signal = new ${task}CompletionSource(state);`)
      this.push('if (input.IsCompleted) 完成(input, signal); else 订阅(signal);')
      this.push('return signal.Task;')
      this.close()
      this.close()
    }
    const notify = (input: string) => terminal ? `await new 组合通知(${input});` : `await ${input}.ConfigureAwait(false);`
    for (const typed of [false, true]) {
      const item = typed ? task + '<T>' : task
      const suffix = typed ? '<T>' : ''
      this.open(`public static ${item} 限时等待${suffix}(${item} input, long ms, ${cancellation} source = null)`)
      this.push('if (input == null) throw new ArgumentException("等待的任务为空");')
      this.push('if (ms < 0 || ms > int.MaxValue) throw new ArgumentException("延时毫秒数超出范围");')
      this.push('return input.IsCompleted ? input : 等待结果(input, (int)ms, source);')
      this.close()
      if (terminal) {
        this.open(`private static ${item} 等待结果${suffix}(${item} input, int ms, ${cancellation} source)`)
        this.push(`var signal = new ${task}CompletionSource${suffix}();`)
        this.push('var timer = new 终端计时(ms, source);')
        this.push(`var first = ${task}.WhenAny(input, timer.结果);`)
        this.open('void 完成()')
        this.push('timer.Dispose();')
        this.push('if (first.GetAwaiter().GetResult() == input) signal.SetFromTask(input);')
        this.push('else if (timer.结果.IsCanceled) signal.SetCanceled(timer.令牌);')
        this.push('else signal.SetException(new TimeoutException("等待任务超时"));')
        this.close()
        this.push('if (first.IsCompleted) 完成(); else new 组合通知(first).OnCompleted(完成);')
        this.push('return signal.Task;')
      } else {
        this.open(`private static async ${item} 等待结果${suffix}(${item} input, int ms, ${cancellation} source)`)
        this.push(this.hotAsync ? 'using var timer = global::__Csay调度.Scope.Timer(source);' :
          `using var timer = source == null ? new ${cancellation}() : ${cancellation}.CreateLinkedTokenSource(source.Token);`)
        this.push(`var delay = ${task}.Delay(ms, timer.Token);`)
        this.push(`var first = ${task}.WhenAny(input, delay);`)
        this.push(notify('first'))
        this.open('if (first.GetAwaiter().GetResult() == delay)')
        this.push('delay.GetAwaiter().GetResult();')
        this.push('throw new TimeoutException("等待任务超时");')
        this.close()
        this.push('timer.Cancel();')
        this.push((typed ? 'return ' : '') + 'input.GetAwaiter().GetResult();')
      }
      this.close()
      this.open(`public static ${task}<${item}> 任一完成${suffix}(IEnumerable<${item}> tasks)`)
      this.push('if (tasks == null) throw new ArgumentException("任务集合为空");')
      this.push(`if (tasks is ICollection<${item}> group && group.Count == 0) throw new ArgumentException("任一完成至少需要一个任务");`)
      if (trackGroups || this.hotAsync) {
        this.push(`var snapshot = tasks as ${item}[] ?? global::System.Linq.Enumerable.ToArray(tasks);`)
        const first = this.hotAsync ? 'global::__Csay调度.Scope.First(snapshot)' : `${task}.WhenAny(snapshot)`
        this.push(trackGroups ? `try { return global::__Csay任务.等待链.组合(${first}, snapshot, true); }` : `try { return ${first}; }`)
      } else this.push(`try { return ${task}.WhenAny(tasks); }`)
      this.push('catch (ArgumentException ex) { throw new ArgumentException("任务集合中有空任务", ex); }')
      this.close()
      const result = typed ? task + '<List<T>>' : task
      this.open(`public static ${result} 全部完成${suffix}(IEnumerable<${item}> tasks)`)
      this.push('if (tasks == null) throw new ArgumentException("任务集合为空");')
      this.push(`var snapshot = tasks as ${item}[] ?? global::System.Linq.Enumerable.ToArray(tasks);`)
      this.push(`${task} done;`)
      if (terminal && !typed) {
        const state = trackGroups ? 'global::__Csay任务.等待链.来源(snapshot)' : 'null'
        this.push('if (snapshot.Length == 1 && snapshot[0] != null)')
        this.push(`    return new 组合通知(snapshot[0]).转交(${state});`)
      }
      this.push(this.hotAsync ? 'try { done = global::__Csay调度.Scope.All(snapshot); }' :
        `try { done = ${task}.WhenAll((${task}[])snapshot); }`)
      this.push('catch (ArgumentException ex) { throw new ArgumentException("任务集合中有空任务", ex); }')
      this.push(trackGroups ? 'return global::__Csay任务.等待链.组合(等待全部(done, snapshot), snapshot, false);' :
        'return 等待全部(done, snapshot);')
      this.close()
      if (terminal && !typed) {
        // 转交任务状态，避免每一层重新抛出同一个异常并追加堆栈。
        this.open(`private static ${task} 等待全部(${task} done, ${task}[] snapshot)`)
        this.push(`var signal = new ${task}CompletionSource();`)
        this.open('void 完成()')
        this.open('if (!done.IsCompletedSuccessfully)')
        this.push('if (done.IsFaulted) _ = done.Exception;')
        this.push('foreach (var item in snapshot) if (item.IsFaulted) { signal.SetFromTask(item); return; }')
        this.push('foreach (var item in snapshot) if (item.IsCanceled) { signal.SetFromTask(item); return; }')
        this.close()
        this.push('signal.SetFromTask(done);')
        this.close()
        this.push('if (done.IsCompleted) 完成(); else new 组合通知(done).OnCompleted(完成);')
        this.push('return signal.Task;')
        this.close()
        continue
      }
      this.open(`private static async ${result} 等待全部${suffix}(${task} done, ${item}[] snapshot)`)
      this.open('try')
      this.push(notify('done'))
      this.close()
      if (this.hotAsync) this.push('catch (global::__Csay调度.Scope.Retired) { throw; }')
      this.open('catch')
      // 不依赖不同运行时的 WhenAll 异常排序。此时所有输入均已结束。
      this.push('foreach (var item in snapshot) if (item.IsFaulted) item.GetAwaiter().GetResult();')
      this.push('foreach (var item in snapshot) if (item.IsCanceled) item.GetAwaiter().GetResult();')
      this.push('throw;')
      this.close()
      if (typed) {
        this.push('var values = new List<T>(snapshot.Length);')
        this.push('foreach (var item in snapshot) values.Add(item.GetAwaiter().GetResult());')
        this.push('return values;')
      }
      this.close()
    }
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
    // 游标按线程隔离，弱引用不会延长存档或大段日志的生存期。
    this.open('private sealed class 文本游标')
    this.push('internal readonly global::System.WeakReference<string> 原文;')
    this.push('internal int 长度 = -1, 下标, 偏移;')
    this.push('internal 文本游标(string s) { 原文 = new global::System.WeakReference<string>(s); }')
    this.close()
    this.push('[global::System.ThreadStatic] private static 文本游标[] 最近文本;')
    this.push('[global::System.ThreadStatic] private static int 下个游标;')
    this.open('private static 文本游标 取得游标(string s)')
    this.push('var items = 最近文本 ??= new 文本游标[4];')
    this.open('for (int i = 0; i < items.Length; i++)')
    this.push('var item = items[i];')
    this.push('if (item == null) return items[i] = new 文本游标(s);')
    this.push('if (item.原文.TryGetTarget(out var text) && object.ReferenceEquals(text, s)) return item;')
    this.close()
    this.push('var next = items[下个游标];')
    this.push('下个游标 = (下个游标 + 1) % items.Length;')
    this.push('next.原文.SetTarget(s);')
    this.push('next.长度 = -1; next.下标 = next.偏移 = 0;')
    this.push('return next;')
    this.close()
    this.open('private static int 文本偏移(string text, int offset, int count)')
    this.push('while (offset < text.Length && count > 0) { offset += char.IsSurrogatePair(text, offset) ? 2 : 1; count--; }')
    this.push('return offset;')
    this.close()
    this.open('private static int 下标偏移(string text, int index)')
    this.push('if (index >= text.Length) return text.Length;')
    this.push('if (text.Length < 64) return 文本偏移(text, 0, index);')
    this.push('var cursor = 取得游标(text);')
    this.push('if (cursor.长度 == text.Length) return index;')
    this.push('int i = cursor.下标, pos = cursor.偏移;')
    this.push('if (i - index > index) i = pos = 0;')
    this.open('while (i > index)')
    this.push('pos -= pos >= 2 && char.IsSurrogatePair(text, pos - 2) ? 2 : 1;')
    this.push('i--;')
    this.close()
    this.push('pos = 文本偏移(text, pos, index - i);')
    this.push('if (pos < text.Length) { cursor.下标 = index; cursor.偏移 = pos; }')
    this.push('return pos;')
    this.close()
    this.push('public static int 文本位置(int index) => index;')
    this.push('public static int 文本位置(long index) => index < 0 ? -1 : index > int.MaxValue ? int.MaxValue : (int)index;')
    this.push('public static int 文本位置(uint index) => index > int.MaxValue ? int.MaxValue : (int)index;')
    this.push('public static int 文本位置(ulong index) => index > int.MaxValue ? int.MaxValue : (int)index;')
    this.open('public static string 文本下标(string text, int index)')
    this.push('if (index < 0) return "";')
    this.push('int start = 下标偏移(text, index);')
    this.push('return text.Substring(start, 文本偏移(text, start, 1) - start);')
    this.close()
    this.open('public static string 截取(string text, int from, int to)')
    this.push('text = text ?? "";')
    this.push('if (from < 0) from = 0;')
    this.push('if (to <= from) return "";')
    this.push('int start = 下标偏移(text, from);')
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
    this.open('public static void 去重(List<bool> list)')
    this.push('if (list.Count < 2) return;')
    this.push('int keep = list.Contains(!list[0]) ? 2 : 1;')
    this.push('if (keep == 2) list[1] = !list[0];')
    this.push('list.RemoveRange(keep, list.Count - keep);')
    this.close()
    this.open('public static int 查找<T>(List<T> list, T value)')
    this.push('return list.IndexOf(value);')
    this.close()
    this.open('public static List<T> 切片<T>(List<T> list, int start, int end)')
    this.push('start = Math.Max(0, Math.Min(start, list.Count));')
    this.push('end = Math.Max(start, Math.Min(end, list.Count));')
    this.push('return list.GetRange(start, end - start);')
    this.close()
    this.open('public static void 插入<T>(List<T> list, int index, T value)')
    this.push('list.Insert(Math.Max(0, Math.Min(index, list.Count)), value);')
    this.close()
    // 数组增删创建新序列，已有别名仍指向旧数组。列表则在原容器上修改。
    this.open('public static List<T> 数组插入<T>(List<T> list, int index, T value)')
    this.push('var result = new List<T>((list?.Count ?? 0) + 1);')
    this.push('if (list != null) result.AddRange(list);')
    this.push('插入(result, index, value);')
    this.push('return result;')
    this.close()
    this.open('public static List<T> 数组删除<T>(List<T> list, int index)')
    this.push('if (list == null || index < 0 || index >= list.Count) return list;')
    this.push('if (list.Count == 1) return null;')
    this.push('var result = new List<T>(list);')
    this.push('result.RemoveAt(index);')
    this.push('return result;')
    this.close()
    // 值类型位置保留一次求值和复合赋值语义，不分配包装对象。
    this.open('public readonly struct 序列位置<T>')
    this.push('private readonly List<T> list;')
    this.push('private readonly int index;')
    this.push('public 序列位置(List<T> list, int index) { this.list = list; this.index = index; }')
    this.push('private int 下标 => index >= 0 && index < list.Count ? index : throw new IndexOutOfRangeException("下标越界");')
    this.push('public T 值 { get => list[下标]; set => list[下标] = value; }')
    this.close()
    this.open('public static 序列位置<T> 定位<T>(List<T> list, int index)')
    this.push('return new 序列位置<T>(list, index);')
    this.close()
    for (const type of ['long', 'uint', 'ulong']) {
      this.open(`public static 序列位置<T> 定位<T>(List<T> list, ${type} index)`)
      this.push(`if (${type === 'long' ? 'index < 0 || ' : ''}index > int.MaxValue) throw new IndexOutOfRangeException("下标越界");`)
      this.push('return new 序列位置<T>(list, (int)index);')
      this.close()
    }
    this.open('public static List<int> 整数范围(int start, int end)')
    this.push('if (start >= end) return new List<int>();')
    this.push('return System.Linq.Enumerable.ToList(System.Linq.Enumerable.Range(start, checked(end - start)));')
    this.close()
    this.open('public static T[] 列表快照<T>(List<T> list)')
    this.push('return list == null ? global::System.Array.Empty<T>() : list.ToArray();')
    this.close()
    // 分别生成数组快照和直接遍历，避免在每一项上经接口调用或判断分支。
    for (const direct of [false, true]) {
      const suffix = direct ? '只读' : ''
      const sequence = direct ? 'list' : '列表快照(list)'
      const loop = (direct ? 'if (list != null) ' : '') + `foreach (T item in ${sequence})`
      this.open(`public static List<T> 筛选${suffix}<T>(List<T> list, global::System.Func<T, bool> predicate)`)
      this.push('var result = new List<T>();')
      this.push(`${loop} if (predicate(item)) result.Add(item);`)
      this.push('return result;')
      this.close()
      this.open(`public static List<TResult> 映射${suffix}<T, TResult>(List<T> list, global::System.Func<T, TResult> transform)`)
      this.push('var result = new List<TResult>(list?.Count ?? 0);')
      this.push(`${loop} result.Add(transform(item));`)
      this.push('return result;')
      this.close()
      this.open(`public static bool 任一${suffix}<T>(List<T> list, global::System.Func<T, bool> predicate)`)
      this.push(`${loop} if (predicate(item)) return true;`)
      this.push('return false;')
      this.close()
      this.open(`public static bool 全部${suffix}<T>(List<T> list, global::System.Func<T, bool> predicate)`)
      this.push(`${loop} if (!predicate(item)) return false;`)
      this.push('return true;')
      this.close()
      this.open(`public static TResult 归并${suffix}<T, TResult>(List<T> list, TResult result, global::System.Func<TResult, T, TResult> combine)`)
      this.push(`${loop} result = combine(result, item);`)
      this.push('return result;')
      this.close()
      this.open(`public static Dictionary<TKey, List<T>> 分组${suffix}<T, TKey>(List<T> list, global::System.Func<T, TKey> select)`)
      this.push('var result = new Dictionary<TKey, List<T>>();')
      this.push(`${loop}`)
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
    }
    this.open('public static T 最大<T>(List<T> list)')
    this.push('if (list == null) return default;')
    this.push('if (list.Count == 0) throw new IndexOutOfRangeException("列表为空");')
    this.push('T best = list[0];')
    this.push('var cmp = Comparer<T>.Default;')
    this.push('for (int i = 1; i < list.Count; i++) if (cmp.Compare(list[i], best) > 0) best = list[i];')
    this.push('return best;')
    this.close()
    this.open('public static string 最大(List<string> list)')
    this.push('if (list == null) return "";')
    this.push('if (list.Count == 0) throw new IndexOutOfRangeException("列表为空");')
    this.push('string best = list[0];')
    this.push('for (int i = 1; i < list.Count; i++) if (StringComparer.Ordinal.Compare(list[i], best) > 0) best = list[i];')
    this.push('return best;')
    this.close()
    this.open('public static T 最小<T>(List<T> list)')
    this.push('if (list == null) return default;')
    this.push('if (list.Count == 0) throw new IndexOutOfRangeException("列表为空");')
    this.push('T best = list[0];')
    this.push('var cmp = Comparer<T>.Default;')
    this.push('for (int i = 1; i < list.Count; i++) if (cmp.Compare(list[i], best) < 0) best = list[i];')
    this.push('return best;')
    this.close()
    this.open('public static string 最小(List<string> list)')
    this.push('if (list == null) return "";')
    this.push('if (list.Count == 0) throw new IndexOutOfRangeException("列表为空");')
    this.push('string best = list[0];')
    this.push('for (int i = 1; i < list.Count; i++) if (StringComparer.Ordinal.Compare(list[i], best) < 0) best = list[i];')
    this.push('return best;')
    this.close()
    this.open('public static void 删除<T>(List<T> list, int index)')
    this.push('if (index < 0 || index >= list.Count) throw new IndexOutOfRangeException("删除位置越界");')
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
      for (const line of UNITY_JSON_STRING.split('\n')) this.push(line)
    } else {
      this.open('public static string JSON字符串(string s)')
      this.push('return JsonSerializer.Serialize(s, JSON选项);')
      this.close()
    }
    for (const line of JSON_WRITER.split('\n')) this.push(line)
    for (const line of JSON_READER.split('\n')) this.push(line)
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
    this.push('[global::System.ThreadStatic] private static string 上次正则模式;')
    this.push('[global::System.ThreadStatic] private static string 上次正则区域;')
    this.push('[global::System.ThreadStatic] private static Regex 上次正则;')
    this.open('private static Regex 正则表达式(string pattern)')
    this.push('string original = pattern, culture = System.Globalization.CultureInfo.CurrentCulture.Name;')
    this.push('if (上次正则 != null && original == 上次正则模式 && culture == 上次正则区域) return 上次正则;')
    this.push('if (pattern.IndexOf(@"\\p{", StringComparison.OrdinalIgnoreCase) >= 0) {')
    this.indent++
    this.push('const string 汉字 = @"[\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uF900-\\uFAFF]";')
    this.push('pattern = pattern.Replace(@"[\\p{Han}]", 汉字).Replace(@"\\p{Han}", 汉字).Replace(@"\\P{Han}", "[^" + 汉字.Substring(1));')
    this.push('pattern = pattern.Replace(@"\\p{Script=Han}", 汉字).Replace(@"\\p{sc=Han}", 汉字).Replace(@"\\P{Script=Han}", "[^" + 汉字.Substring(1)).Replace(@"\\P{sc=Han}", "[^" + 汉字.Substring(1));')
    this.push('var 脚本表 = new Dictionary<string, string> { { "Greek", "IsGreek" }, { "Cyrillic", "IsCyrillic" }, { "Hebrew", "IsHebrew" }, { "Arabic", "IsArabic" }, { "Devanagari", "IsDevanagari" }, { "Hiragana", "IsHiragana" }, { "Katakana", "IsKatakana" }, { "Thai", "IsThai" } };')
    this.push('foreach (var 项 in 脚本表) { pattern = pattern.Replace(@"\\p{Script=" + 项.Key + "}", @"\\p{" + 项.Value + "}").Replace(@"\\p{" + 项.Key + "}", @"\\p{" + 项.Value + "}").Replace(@"\\P{Script=" + 项.Key + "}", @"\\P{" + 项.Value + "}").Replace(@"\\P{" + 项.Key + "}", @"\\P{" + 项.Value + "}"); }')
    this.indent--
    this.push('}')
    this.push('if (pattern.Contains("(?P<")) pattern = Regex.Replace(pattern, @"\\(\\?P<([A-Za-z_]\\w*)>", "(?<$1>");')
    this.push("if (pattern.IndexOf('.') >= 0) {")
    this.indent++
    this.push('var 点模式 = new System.Text.StringBuilder(pattern.Length);')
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
    this.indent--
    this.push('}')
    this.open('try')
    this.push('var regex = new Regex(pattern, RegexOptions.ECMAScript);')
    this.push('if (original.Length <= 4096) { 上次正则模式 = original; 上次正则区域 = culture; 上次正则 = regex; }')
    this.push('return regex;')
    this.close()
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
    this.push('return 码点长度(text, 0, match.Index);')
    this.close()
    this.open('public static List<int> 正则查找全部(string text, string pattern)')
    this.push('var list = new List<int>();')
    this.push('var regex = 正则表达式(pattern);')
    this.push('if (regex == null) return list;')
    this.push('int previous = 0, position = 0;')
    this.open('for (var match = regex.Match(text); match.Success; match = match.NextMatch())')
    this.push('position += 码点长度(text, previous, match.Index);')
    this.push('previous = match.Index;')
    this.push('list.Add(position);')
    this.close()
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
    this.push('for (var match = regex.Match(text); match.Success; match = match.NextMatch()) list.Add(match.Value);')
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
    this.push('for (var match = regex.Match(text); match.Success; match = match.NextMatch()) { list.Add(text.Substring(last, match.Index - last)); last = match.Index + match.Length; }')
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
    for (const t of ['int', 'uint', 'long', 'ulong']) {
      this.push(`public static string 显示(${t} value) => value.ToString(System.Globalization.CultureInfo.InvariantCulture);`)
    }
    this.push('public static string 显示(char value) => value.ToString();')
    this.push('public static string 显示(bool value) => value ? "真" : "假";')
    for (const t of ['int', 'long']) {
      this.open(`public static void 追加文本(System.Text.StringBuilder buffer, ${t} value)`)
      // 负号固定为 ASCII，最小负数取绝对值时也不能溢出。
      this.push(`if (value < 0) buffer.Append('-').Append(unchecked((u${t})(-value)));`)
      this.push('else buffer.Append(value);')
      this.close()
    }
    for (const t of ['uint', 'ulong', 'char'])
      this.push(`public static void 追加文本(System.Text.StringBuilder buffer, ${t} value) => buffer.Append(value);`)
    this.push('public static void 追加文本(System.Text.StringBuilder buffer, bool value) => buffer.Append(value ? "真" : "假");')
    this.push('public static void 追加文本(System.Text.StringBuilder buffer, object value) => buffer.Append(显示(value));')
    this.open('public static string 显示(object value)')
    this.push('if (value == null) return "空";')
    this.push('if (value is Exception error) return error.Message;')
    this.push('if (value is IList || value is IDictionary || value is IJSON对象) return JSON序列化(value);')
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
    this.open('public static int 比较整数(ulong left, long right)')
    this.push('return right < 0 ? 1 : left.CompareTo((ulong)right);')
    this.close()
    this.push('public static int 比较整数(long left, ulong right) => -比较整数(right, left);')
    this.open('public static long 取整数(object value)')
    this.push('if (value == null) return 0;')
    this.push('if (value is ulong number) return unchecked((long)number);')
    this.push('if (value is string digits && ulong.TryParse(digits, System.Globalization.NumberStyles.Integer, System.Globalization.CultureInfo.InvariantCulture, out var whole)) return unchecked((long)whole);')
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
    this.push('if (值 is global::System.Threading.Tasks.TaskCanceledException) return "任务已取消";')
    this.push('return 值 == null ? "" : 值.Message;')
    this.close()
    this.open('public static string 异常类型(Exception 值)')
    this.push('if (值 == null) return "";')
    this.push('if (值 is IOException) return "文件异常";')
    this.push('if (值 is ArgumentException) return "参数异常";')
    this.push('if (值 is InvalidOperationException) return "状态异常";')
    this.push('if (值 is IndexOutOfRangeException) return "越界异常";')
    this.push('if (值 is FormatException) return "格式异常";')
    this.push('if (值 is OperationCanceledException) return "取消异常";')
    this.push('if (值 is TimeoutException) return "超时异常";')
    this.push('return "异常";')
    this.close()
    this.open('public static bool 异常相等(Exception 甲, Exception 乙)')
    this.push('if (甲 == null || 乙 == null) return 甲 == 乙;')
    this.push('return 异常类型(甲) == 异常类型(乙) && 异常信息(甲) == 异常信息(乙);')
    this.close()
    this.open('public static string 询问(string 提示 = "")')
    this.push('if (!string.IsNullOrEmpty(提示)) Console.Write(提示);')
    this.push('return Console.ReadLine() ?? "";')
    this.close()
    this.open('public static List<string> 命令行参数()')
    this.push('var args = Environment.GetCommandLineArgs();')
    this.push('var result = new List<string>(Math.Max(0, args.Length - 1));')
    this.push('for (int i = 1; i < args.Length; i++) result.Add(args[i]);')
    this.push('return result;')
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
    this.push('if (s.Length < 64) return 码点长度(s, 0, s.Length);')
    this.push('var cursor = 取得游标(s);')
    this.push('if (cursor.长度 < 0) cursor.长度 = 码点长度(s, 0, s.Length);')
    this.push('return cursor.长度;')
    this.close()
    this.open('private static int 码点长度(string s, int start, int end)')
    this.push('int n = end - start;')
    this.push('for (int i = start; i < end; i++) if (char.IsLowSurrogate(s[i]) && i > 0 && char.IsHighSurrogate(s[i - 1])) n--;')
    this.push('return n;')
    this.close()
    this.open('public static string 重复文本(string s, int 次数)')
    this.push('if (次数 <= 0 || string.IsNullOrEmpty(s)) return "";')
    this.push('if (次数 == 1) return s;')
    this.push('if (s.Length == 1) return new string(s[0], 次数);')
    this.push('var b = new System.Text.StringBuilder(checked(s.Length * 次数));')
    this.push('for (int i = 0; i < 次数; i++) b.Append(s);')
    this.push('return b.ToString();')
    this.close()
    this.open('public static string 填充文本(string s, int 宽度, string 填充)')
    this.push('if (宽度 <= 0 || 填充.Length == 0) return s;')
    this.push('int needed = 宽度 - 码点长度(s);')
    this.push('if (needed <= 0) return s;')
    this.push('if (填充.Length == 1) return s.PadRight(checked(s.Length + needed), 填充[0]);')
    this.push('int unit = 码点长度(填充), count = needed / unit;')
    this.push('int tail = 文本偏移(填充, 0, needed % unit);')
    this.push('var b = new System.Text.StringBuilder(s, checked(s.Length + count * 填充.Length + tail));')
    this.push('for (int i = 0; i < count; i++) b.Append(填充);')
    this.push('b.Append(填充, 0, tail);')
    this.push('return b.ToString();')
    this.close()
    this.open('public static int 查找文本(string s, string 子串)')
    this.push('int i = s.IndexOf(子串, StringComparison.Ordinal);')
    this.push('if (i < 0) return -1;')
    this.push('return 码点长度(s, 0, i);')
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
    this.emitUnityHelpers()
  }

  private emitUnityHelpers(): void {
    if (this.unity) {
      if (!this.hotEntry) {
        this.push('#if UNITY_6000_6_OR_NEWER || UNITY_7000_0_OR_NEWER')
        this.push('[global::Unity.Scripting.LifecycleManagement.AutoStaticsCleanup]')
        this.push('#endif')
      }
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
    this.bindTopLevelVars()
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
    if (this.unity && !this.hotComponent) {
      this.emitUnityGlobals()
      if (this.unit.stmts.some(s => s.kind !== 'localFunc')) this.emitUnityStart()
      return
    }
    this.open('public static class 入口')
    this.bindTopLevelVars()
    if (this.hotEntry) this.push('public const int CsayHotModuleVersion = 1;')
    if (this.hotComponent) {
      this.push(`public static Type CsayHotComponentType() => typeof(${qualifiedCSharpType(this.hotComponent)});`)
      this.push('internal sealed class CsayContainerShapeAttribute : global::System.Attribute { public CsayContainerShapeAttribute(string shape) {} }')
    }
    for (const s of this.unit.stmts) {
      if (s.kind === 'localFunc' && !(this.unity && UNITY_PRELUDE_FUNCS.has(s.name))) {
        const exported = this.unity || (this.hotEntry !== undefined && this.hotComponent === undefined &&
          s.sourceFile === this.hotEntry && !s.genericInstance && !!s.modifiers?.includes('公开'))
        this.withHotSource(s.sourceFile, () => this.emitLocalFunc(s, true, exported))
      }
    }
    if (this.hotEntry) { this.close(); return }
    this.emitTopLevelVars()
    const main = this.out.length
    this.terminalMain = true
    this.push('public static void Main()')
    this.push('{')
    this.indent++
    this.push('if (Console.IsInputRedirected) Console.InputEncoding = new global::System.Text.UTF8Encoding(false);')
    this.push('if (Console.IsOutputRedirected) Console.OutputEncoding = new global::System.Text.UTF8Encoding(false);')
    for (const s of this.unit.stmts) this.emitTopLevelStmt(s)
    this.indent--
    this.push('}')
    this.terminalMain = false
    if (this.emittedAwait) {
      this.out[main] = this.out[main].replace('public static void Main()', 'private static void __Csay主程序(__Csay调度 __调度)')
      this.emitTerminalScheduler()
    }
    this.close()
  }

  // 只在终端入口接管调度。Unity 和热重载模块继续使用宿主的上下文。
  private emitTerminalScheduler(): void {
    const threading = 'global::System.Threading'
    const context = threading + '.SynchronizationContext'
    const task = threading + '.Tasks.Task'
    const queue = `Queue<(${threading}.SendOrPostCallback callback, object state)>`
    this.open(`private sealed class __Csay就绪 : ${queue}`)
    this.push('public volatile bool pending;')
    this.push('public bool sleeping;')
    this.close()
    this.open(`private sealed class __Csay调度 : ${context}`)
    this.push('private readonly __Csay就绪 ready;')
    this.push('public __Csay调度(__Csay就绪 queue) { ready = queue; }')
    this.open(`public override void Post(${threading}.SendOrPostCallback callback, object state)`)
    this.open('lock (ready)')
    this.push('ready.Enqueue((callback, state));')
    this.push('ready.pending = true;')
    this.push(`if (ready.sleeping) ${threading}.Monitor.Pulse(ready);`)
    this.close()
    this.close()
    this.push(`public void 等待(${task} input) { 推进(input); input.GetAwaiter().GetResult(); }`)
    this.push(`public T 等待<T>(${task}<T> input) { 推进(input); return input.GetAwaiter().GetResult(); }`)
    this.push('public void 让出() { if (ready.pending) 推进(null); }')
    this.open(`private void 推进(${task} target)`)
    this.push('bool subscribed = false;')
    this.open('while (target == null || !target.IsCompleted)')
    this.push(`(${threading}.SendOrPostCallback callback, object state) next;`)
    this.open('lock (ready)')
    this.open('if (ready.Count == 0)')
    this.push('if (target == null) return;')
    // 只在队列排空后订阅一次。定时器和组合任务可能在其他线程完成，没有用户回调入队。
    this.open('if (!subscribed)')
    this.push(`_ = target.ContinueWith((_, gate) => { lock (gate) ${threading}.Monitor.Pulse(gate); }, ready,`)
    this.push(`    ${threading}.CancellationToken.None, ${task}ContinuationOptions.ExecuteSynchronously, ${task}Scheduler.Default);`)
    this.push('subscribed = true;')
    this.close()
    this.push('ready.sleeping = true;')
    this.push(`try { while (ready.Count == 0 && !target.IsCompleted) ${threading}.Monitor.Wait(ready); }`)
    this.push('finally { ready.sleeping = false; }')
    this.close()
    this.push('if (target != null && target.IsCompleted) return;')
    this.push('next = ready.Dequeue();')
    this.push('ready.pending = ready.Count != 0;')
    this.close()
    // 相同上下文会让 Task 在完成时直接调用等待方，绕过队列里更早就绪的任务。
    this.push('SetSynchronizationContext(new __Csay调度(ready));')
    this.push('try { next.callback(next.state); }')
    this.push('finally { SetSynchronizationContext(this); }')
    this.push('if (target == null) return;')
    this.close()
    this.close()
    this.close()
    this.open('public static void Main()')
    this.push(`var previous = ${context}.Current;`)
    this.push('var scheduler = new __Csay调度(new __Csay就绪());')
    this.open('try')
    this.push(`${context}.SetSynchronizationContext(scheduler);`)
    this.push('__Csay主程序(scheduler);')
    this.close()
    this.open('finally')
    this.push(`${context}.SetSynchronizationContext(previous);`)
    this.close()
    this.close()
  }

  private bindTopLevelVars(): void {
    for (const s of this.unit.stmts) if (s.kind === 'var') this.setLocalType(s.name, s.type)
  }

  private emitTopLevelVars(global = false): void {
    for (const s of this.unit.stmts) {
      if (s.kind !== 'var') continue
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
      const init = this.statementValue(s.init, type)
      this.push(`${s.name} = ${init};`)
      this.setLocalType(s.name, s.type)
      return
    }
    this.emitStmt(s)
  }

  private emitHotTable(table: HotTable, name: string, type: string, header: string, line: number) {
    const x = csharpIdentifier(table.name)
    const suffix = type === 'ulong' ? 'UL' : type === 'long' ? 'L' : ''
    const literal = (n: bigint) => String(n) + suffix
    const { starts, slopes, offsets } = table
    // 小表直接比较，不引入数组和类初始化。
    if (starts.length <= 8) {
      this.sourceLine(line)
      this.open(header)
      for (let i = 0; i < starts.length; i++) {
        const test = i + 1 < starts.length ? `if (${x} < ${literal(starts[i + 1])}) ` : ''
        this.push(`${test}return unchecked(${x} * ${literal(slopes[i])} + ${literal(offsets[i])});`)
      }
      this.close()
      return
    }
    // 表跟随规则 DLL 卸载。第一档从该类型的最小值开始，未命中时取插入点前一档。
    const owner = 'λ档位λ' + name
    this.open(`private static class ${owner}`)
    const column = (field: string, values: bigint[]) => {
      if (values.every(n => n === values[0])) return literal(values[0])
      this.push(`internal static readonly ${type}[] ${field} = new ${type}[] { ${values.map(literal).join(',')} };`)
      return `${owner}.${field}[λ档]`
    }
    const first = starts[1], last = starts.at(-1)!
    const stride = starts[2] - first
    const regular = starts.every((n, i) => i < 3 || n - starts[i - 1] === stride)
    if (!regular) column('起点', starts)
    const slope = column('系数', slopes)
    const offset = column('常数', offsets)
    this.close()
    this.sourceLine(line)
    this.open(header)
    if (regular) {
      // 跨越有符号边界的距离可能超出 long；先限定区间，再做无符号减法。
      const index = `unchecked((ulong)${x} - (ulong)(${literal(first)}))` + (stride === 1n ? '' : ` / ${stride}UL`)
      this.push(`int λ档 = ${x} < ${literal(first)} ? 0 : ${x} >= ${literal(last)} ? ${starts.length - 1} : 1 + (int)(${index});`)
    } else {
      this.push(`int λ档 = global::System.Array.BinarySearch(${owner}.起点, ${x});`)
      this.push('if (λ档 < 0) λ档 = ~λ档 - 1;')
    }
    this.push(`return unchecked(${x} * ${slope} + ${offset});`)
    this.close()
  }

  private emitLocalFunc(s: Stmt & { kind: 'localFunc' }, top: boolean, global = false): void {
    const previousSource = this.sourcePath
    const outer = this.localTypes
    this.localTypes = outer.child()
    const main = this.terminalMain
    this.terminalMain = false
    if (previousSource && s.genericOrigin && !/["\r\n]/.test(s.genericOrigin)) {
      this.sourcePath = posix.normalize(posix.join(posix.dirname(previousSource), s.genericOrigin))
    }
    try {
      const mods = top ? (global ? 'public static ' : 'internal static ') : ''
      const name = s.genericInstance ? this.unityFunctionNames.get(s.name) ?? s.name : s.name
      const frame = top && this.hotFrames?.has(s.name)
        ? '[global::System.Runtime.CompilerServices.MethodImpl(global::System.Runtime.CompilerServices.MethodImplOptions.NoInlining)] ' : ''
      const parameters = this.params(s.params)
      const result = this.resolveType(s.ret)
      if (this.waitBodies?.has(s.body)) {
        this.sourceLine(s.line)
        return this.emitWaitBody(mods, result, name, s.params, parameters, s.body, top ? 'private static ' : '')
      }
      const header = `${frame}${mods}${s.modifiers?.includes('异步') ? 'async ' : ''}${result} ${name}(${parameters})`
      const table = top && this.hotTables?.get(s.name)
      if (table) return this.emitHotTable(table, name, this.resolveType(s.ret), header, s.line)
      const only = s.body.kind === 'block' && s.body.stmts.length === 1 ? s.body.stmts[0] : undefined
      // 同一源码行的简单方法只需要一次行号映射，保留原有的语句生成规则。
      if (this.hotEntry && top && only && (only.kind === 'return' || only.kind === 'expr') &&
          only.line === s.line && s.body.line === s.line) {
        const row = `${header} { ${this.capture(() => this.emitStatement(only))} }`
        // 连续的单行方法与源码逐行对齐，可以沿用同一段 #line。
        const last = this.lastSimple
        if (last && last.path === this.sourcePath && last.line + 1 === s.line &&
            last.end + 1 === this.out.length && this.out.at(-1)?.trimStart() === '#line default') {
          this.out.pop()
        } else this.sourceLine(s.line)
        this.push(row)
        if (this.sourcePath && !/[\r\n]/.test(row)) {
          this.lastSimple = { path: this.sourcePath, line: s.line, end: this.out.length }
        }
        return
      }
      this.sourceLine(s.line)
      this.push(header)
      this.emitStmt(s.body)
    } finally {
      this.sourcePath = previousSource
      this.terminalMain = main
      this.localTypes = outer
      this.expressionTypes = undefined
    }
  }

  // ---------------- 语句 ----------------

  private emitStmt(s: Stmt): void {
    this.sourceLine(s.line)
    const buffers = this.textLoops.loops.get(s)
    if (buffers) {
      for (const b of buffers) this.push(`global::System.Text.StringBuilder ${b.temp} = null;`)
      this.open('try')
      this.sourceLine(s.line)
      this.emitStatement(s)
      this.close()
      this.open('finally')
      for (const b of buffers) this.push(`if (${b.temp} != null) ${b.name} = ${b.temp}.ToString();`)
      this.close()
      return
    }
    const write = this.textLoops.writes.get(s)
    if (write) {
      const { temp, name } = write.buffer
      const buffer = `(${temp} ??= new global::System.Text.StringBuilder(${name}))`
      const value = this.expr(write.value)
      this.push(this.isString(write.value) ? `${buffer}.Append(${value});` : `Csay运行时.追加文本(${buffer}, ${value});`)
      return
    }
    this.emitStatement(s)
  }

  private emitStatement(s: Stmt): void {
    switch (s.kind) {
      case 'block':
        this.push('{')
        this.indent++
        this.withLocals(() => { for (const x of s.stmts) this.emitStmt(x) })
        this.indent--
        this.push('}')
        return
      case 'var': {
        const type = this.resolveType(s.type)
        const init = s.init !== null ? ` = ${this.statementValue(s.init, type)}` : type.endsWith('?') ? ' = null' : ''
        this.push(`${type} ${s.name}${init};`)
        this.setLocalType(s.name, s.type)
        return
      }
      case 'expr':
        this.push(`${this.exprStmt(s.expr)};`)
        return
      case 'if': {
        const binding = patternBinding(s.then)
        if (binding && s.then.kind === 'block' && s.cond.kind === 'binary') {
          const matched = `__csayMatched${this.nextPattern++}`
          const type = this.resolveType(binding.type)
          const input = this.expr(s.cond.left)
          const test = s.cond.right.kind === 'name' && s.cond.right.testType
            ? `Csay运行时.匹配容器<${type}>(${input}, "${containerShape(binding.type)}", out var ${matched})`
            : `${input} is ${type} ${matched}`
          this.open(`if (${test})`)
          this.push(`${type} ${binding.name} = ${matched};`)
          const body = s.then.stmts
          this.withLocals(() => {
            this.setLocalType(binding.name, binding.type)
            for (const st of body.slice(1)) this.emitStmt(st)
          })
          this.close()
        } else {
          this.push(`if (${this.expr(s.cond)})`)
          this.emitBody(s.then)
        }
        if (s.els !== null) {
          this.push('else')
          this.emitBody(s.els)
        }
        return
      }
      case 'while':
        this.push(`while (${this.expr(s.cond)})`)
        this.emitBody(s.body)
        return
      case 'dowhile':
        this.push('do')
        this.emitBody(s.body)
        this.push(`while (${this.expr(s.cond)});`)
        return
      case 'for': return this.withLocals(() => {
        let init = ''
        if (s.init !== null) {
          if (s.init.kind === 'var') {
            init = `${this.resolveType(s.init.type)} ${s.init.name}` +
              (s.init.init === null ? '' : ` = ${this.expr(s.init.init, this.resolveType(s.init.type))}`)
            this.setLocalType(s.init.name, s.init.type)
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
      })
      case 'foreach': {
        const elem = s.elemType === null || (s.elemType.kind === 'named' && s.elemType.name === '条目')
          ? 'var' : this.resolveType(s.elemType)
        const expr = iterationSource(s.iter)
        if (expr.kind === 'array' && !expr.elems.length) return this.push('{}')
        const range = expr.kind === 'binary' && expr.op === '..' ? expr : undefined
        const iter = range ? '' : this.expr(s.iter)
        const inferred = elem !== 'var' ? elem : range ? 'int' : s.sequence === 'text' ? 'string' : this.listElement(s.iter)
        const alias = this.captureAliases.get(s.name)
        const outer = this.iterationTypes.get(s.name)
        const shadow = this.iterationTypes.has(s.name)
        const item = shadow || alias || this.localTypes.has(s.name) ? `__csayItem${this.fresh++}` : s.name
        if (range) {
          const i = `__csayIndex${this.fresh++}`, end = `__csayEnd${this.fresh++}`
          this.open(`for (int ${i} = (int)(${this.expr(range.left)}), ${end} = (int)(${this.expr(range.right)}); ${i} < ${end}; ${i}++)`)
          this.push(`${elem} ${item} = ${i};`)
        } else if (s.sequence === 'text') {
          const text = `__csayText${this.fresh++}`, i = `__csayOffset${this.fresh++}`
          this.push(`string ${text} = ${iter};`)
          this.open(`for (int ${i} = 0; ${text} != null && ${i} < ${text}.Length;)`)
          const width = `__csayWidth${this.fresh++}`
          this.push(`int ${width} = char.IsSurrogatePair(${text}, ${i}) ? 2 : 1;`)
          this.push(`${elem} ${item} = ${text}.Substring(${i}, ${width});`)
          this.push(`${i} += ${width};`)
        } else if (s.sequence === 'array') {
          // 数组增删会换引用；本轮固定原数组，但仍能看到原数组中元素的变化。
          const array = `__csayArray${this.fresh++}`, i = `__csayIndex${this.fresh++}`
          this.push(`var ${array} = ${iter};`)
          this.open(`for (int ${i} = 0; ${array} != null && ${i} < ${array}.Count; ${i}++)`)
          this.push(`${elem} ${item} = ${array}[${i}];`)
        } else {
          const source = s.sequence === 'list' && !freshList(s.iter) ? `Csay运行时.列表快照(${iter})` : iter
          const value = `__csayValue${this.fresh++}`
          this.open(`foreach (var ${value} in ${source})`)
          this.push(`${elem} ${item} = ${value};`)
        }
        if (item !== s.name) this.captureAliases.set(s.name, item)
        this.iterationTypes.set(s.name, inferred)
        this.expressionTypes = undefined
        this.emitBody(s.body)
        this.close()
        if (alias !== undefined) this.captureAliases.set(s.name, alias)
        else this.captureAliases.delete(s.name)
        if (shadow) this.iterationTypes.set(s.name, outer)
        else this.iterationTypes.delete(s.name)
        this.expressionTypes = undefined
        return
      }
      case 'switch': {
        const subject = this.expr(s.subject)
        this.push(`switch (${s.integerSubject === '字符' ? `(int)(${subject})` : subject})`)
        this.push('{')
        this.indent++
        for (const group of selectionGroups(s.clauses)) {
          for (const label of group.labels) {
            const range = caseBounds(label)
            if (range) {
              const value = this.next('λcase')
              this.push(`case var ${value} when ${value} >= ${range.low} && ${value} <= ${range.high}:`)
            } else if (isLiteralCase(label)) this.push(`case ${this.expr(label)}:`)
            else {
              const value = this.next('λcase')
              const other = this.expr(label)
              const equal = s.integerSubject ? `(decimal)${value} == (decimal)(${other})` : `${value} == (${other})`
              this.push(`case var ${value} when ${equal}:`)
            }
          }
          if (group.fallback) this.push('default:')
          this.push('{')
          this.indent++
          this.withLocals(() => { for (const x of group.stmts) this.emitStmt(x) })
          if (!group.stmts.length || !this.terminates(group.stmts[group.stmts.length - 1])) this.push('break;')
          this.indent--
          this.push('}')
        }
        this.indent--
        this.push('}')
        return
      }
      case 'return':
        if (s.integerCast && s.value) this.push(`return unchecked((${PRIM[s.integerCast]})(${this.expr(s.value)}));`)
        else this.push(s.value === null ? 'return;' : `return ${this.statementValue(s.value)};`)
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
        for (const c of s.catches) this.withLocals(() => {
          this.setLocalType(c.name, c.type)
          let condition = c.filter ? this.expr(c.filter) : ''
          if (this.hotAsync) condition = `!((global::System.Exception)${c.name} is global::__Csay调度.Scope.Retired)` +
            (condition ? ` && (${condition})` : '')
          const filter = condition ? ` when (${condition})` : ''
          this.push(`catch (${this.resolveType(c.type)} ${c.name})${filter}`)
          this.emitBody(c.body)
        })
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
    this.withLocals(() => this.emitStmt(s))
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
    const code = this.renderExpr(e, expected)
    return e.boxedShape ? `Csay运行时.记容器(${code}, "${e.boxedShape}")` : code
  }

  private renderExpr(e: Expr, expected?: string): string {
    switch (e.kind) {
      case 'int':
        if (integerLiteralType(e.text) === '无符号长整数')
          return expected === 'Csay十进制' ? `Csay十进制.从长(${e.text}UL)` : e.text + 'UL'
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
        return qualifiedCSharpType(e.name)
      case 'this':
        return 'this'
      case 'base':
        return 'base'
      case 'value':
        return 'value'
      case 'binary': {
        if (e.uint64) {
          const a = this.expr(e.left), b = this.expr(e.right)
          if (['==', '!=', '<', '<=', '>', '>='].includes(e.op)) {
            if (e.uint64 === 'both') return `(${a} ${e.op} ${b})`
            return `(Csay运行时.比较整数(${a}, ${b}) ${e.op} 0)`
          }
          return `unchecked((ulong)(${a}) ${e.op} (ulong)(${b}))`
        }
        if (e.textConcat) {
          const a = this.textPart(e.left, e.textConcat !== 'right')
          const b = this.textPart(e.right, e.textConcat !== 'left')
          return `(${a} + ${b})`
        }
        if (e.op === '是') {
          if (e.right.kind !== 'name') throw new CSharpUnsupported('「是」右边必须是类型名')
          if (e.right.testType) {
            const type = this.resolveType(e.right.testType)
            return `Csay运行时.匹配容器<${type}>(${this.expr(e.left)}, "${containerShape(e.right.testType)}", out _)`
          }
          const type = e.right.name === '空' ? 'null' : this.resolveType({ ...e.right, kind: 'named', typeArgs: [] })
          return `(${this.expr(e.left)} is ${type})`
        }
        if (e.op === '..') {
          const a = this.expr(e.left)
          const b = this.expr(e.right)
          return `Csay运行时.整数范围((int)(${a}), (int)(${b}))`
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
          return op === '!=' ? `(!${same})` : `(${same})`
        }
        if (leftType === 'Csay十进制' || rightType === 'Csay十进制') {
          const dec = (x: Expr): string => {
            if (x.kind === 'float' || x.kind === 'int') return this.expr(x, 'Csay十进制')
            return this.decimalValue(this.expr(x), this.exprType(x))
          }
          return `(${dec(e.left)} ${op} ${dec(e.right)})`
        }
        return `(${this.expr(e.left)} ${op} ${this.expr(e.right)})`
      }
      case 'unary': {
        if (e.op === '等待') return `(${this.exprStmt(e)})`
        const minimum = signedMinimum(e)
        if (minimum) return minimum === '整数' ? 'int.MinValue' : 'long.MinValue'
        const op = UNARY[e.op] ?? e.op
        return `(${op}${this.expr(e.operand)})`
      }
      case 'postfix':
        return `(${this.expr(e.operand)}${e.op})`
      case 'assign':
        return `(${this.assignText(e)})`
      case 'cond':
        if (e.boxBranches) return `(${this.expr(e.cond)} ? (object)(${this.expr(e.then)}) : (object)(${this.expr(e.else)}))`
        return `(${this.expr(e.cond)} ? ${this.expr(e.then)} : ${this.expr(e.else)})`
      case 'call':
        return this.call(e)
      case 'named':
        throw new CSharpUnsupported('命名参数只能出现在调用实参里')
      case 'byref':
        throw new CSharpUnsupported('引用/输出实参只能出现在调用实参里')
      case 'member': {
        if (e.unityAlias) return this.unityMember(e, e.unityAlias)
        if (e.constOwner) {
          const key = e.constOwner + '.' + e.name
          const constant = this.constFields.get(key)
          return constant === undefined ? qualifiedCSharpType(e.constOwner) + '.' + e.name : this.expr(constant)
        }
        if (e.csayType) {
          const raw = `${this.expr(e.target)}${e.nullSafe ? '?.' : '.'}${e.name}`
          return e.nullSafe ? this.nullSafe(raw, e.name, e.csayType) : raw
        }
        const path = this.memberPath(e.target)
        if (path !== null) {
          if (this.typeKind.get(path) === 'enum' && path.includes('.')) return `${qualifiedCSharpType(path)}.${e.name}`
          const enumName = path.split('.').pop() ?? path
          if (this.unity && UNITY_ENUM_MEMBERS[enumName] !== undefined) {
            if (enumName === '动画更新' && e.name === '物理') {
              this.hotUnityMembers?.add('固定动画更新')
              return 'Unity运行时.固定动画更新'
            }
            const member = UNITY_ENUM_MEMBERS[enumName][1][e.name]
            if (this.hotUnityMembers && enumName === '摩擦组合' && member !== undefined)
              return `UnityEngine.PhysicsMaterialCombine.${member}`
            if (member !== undefined) return `${UNITY_ENUM_MEMBERS[enumName][0]}.${member}`
          }
          if (this.typeKind.get(enumName) === 'enum') return `${enumName}.${e.name}`
        }
        const target = this.expr(e.target)
        if (e.name === '长度') return `Csay运行时.长度(${target})`
        if (e.name === '数量') return `Csay运行时.数量(${target})`
        const name = this.memberName(e.name)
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
        if (e.sequence === 'list' || e.sequence === 'array') return `Csay运行时.定位(${target}, ${this.expr(e.index)}).值`
        if (e.sequence === 'text' || this.exprType(e.target) === 'string') return `Csay运行时.文本下标(${target}, Csay运行时.文本位置(${this.expr(e.index)}))`
        return `${target}[${this.expr(e.index)}]`
      }
      case 'copy': {
        let tt: TypeRef | undefined
        if (e.target.kind === 'name') tt = this.localTypes.get(e.target.name) ?? this.memberTypes.get(e.target.name)
        else if (e.target.kind === 'member') tt = this.memberType(e.target)
        else if (e.target.kind === 'call') {
          if (e.target.callee.kind === 'member') tt = this.memberType(e.target.callee)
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
        const args = this.constructorArgs(e.type, e.args, e.overload)
        const inits = e.inits === undefined || e.inits.length === 0
          ? ''
          : ` { ${e.inits.map((x) => `${x.name} = ${this.expr(x.value)}`).join(', ')} }`
        if (this.unity && (type === 'Vector3' || type === 'Vector2' || type === 'Vector4' || type === 'Color' || type === 'Rect')) {
          return `new ${type}(${args.map((a) => `(float)(${a})`).join(', ')})${inits}`
        }
        return `new ${type}(${args.join(', ')})${inits}`
      }
      case 'cast':
        if (e.unboxContainer) {
          return `Csay运行时.取容器<${this.resolveType(e.type)}>(${this.expr(e.expr)}, "${containerShape(e.type)}")`
        }
        if (e.type.kind === 'named' && e.type.name === '文本') {
          return `Csay运行时.显示(${this.expr(e.expr)})`
        }
        if (e.type.kind === 'named' && e.type.name === '十进制') {
          const source = this.exprType(e.expr)
          if (source === 'Csay十进制') return this.expr(e.expr)
          if (source === 'object') return `Csay十进制.从文本(Csay运行时.显示(${this.expr(e.expr)}))`
          if (source === 'string' || source === '文本') return `Csay十进制.从文本(${this.expr(e.expr)})`
          return this.decimalValue(this.expr(e.expr), source)
        }
        if (this.exprType(e.expr) === 'Csay十进制') {
          const target = this.resolveType(e.type)
          if (target === 'ulong') return `((ulong)(${this.expr(e.expr)}))`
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
        {
          const type = this.resolveType(e.type)
          const cast = `((${type})(${this.expr(e.expr)}))`
          // 常量和变量的显式整数转换都按目标位宽截断。
          return ['int', 'long', 'short', 'sbyte', 'byte', 'ushort', 'uint', 'ulong'].includes(type)
            ? `unchecked${cast}` : cast
        }
      case 'array': {
        const elem = expected !== undefined && expected.startsWith('List<') && expected.endsWith('>')
          ? expected.slice(5, -1)
          : (e.elems.length > 0 ? this.arrayElemType(e.elems[0]) : null)
        if (elem === null) throw new CSharpUnsupported('数组字面量需要能推断的元素类型')
        if (e.elems.length === 0) return `new List<${elem}>()`
        return `new List<${elem}> { ${e.elems.map((x) => this.arg(x, elem)).join(', ')} }`
      }
      case 'paren':
        return `(${this.expr(e.expr, expected)})`
      case 'lambda': {
        this.emittedLambdas++
        const ps = e.params.map((p) => `${this.resolveType(p.type)} ${p.name}`).join(', ')
        const captures = this.snapshotLambda === e ? [] : this.lambdaCaptures(e)
        const outer = this.localTypes
        const saved = this.captureAliases
        this.captureAliases = new Map(saved)
        this.localTypes = outer.child()
        for (const p of e.params) this.setLocalType(p.name, p.type)
        const values: string[] = [], aliases: string[] = []
        for (const name of captures) {
          const alias = `__cap${this.captureSeq++}`
          values.push(saved.get(name) ?? name)
          aliases.push(alias)
          this.captureAliases.set(name, alias)
        }
        try {
          const body = e.body.kind === 'block' ? this.capture(() => this.emitStmt(e.body as Stmt))
            : e.retType === '无' ? this.exprStmt(e.body) + ';' : `return ${this.expr(e.body)};`
          if (values.length && this.isDelegateType(expected)) {
            // 在实参自己的求值位置捕获，不能提前到调用前或延后到回调执行时。
            const pattern = aliases.length === 1 ? aliases[0] : '(' + aliases.join(', ') + ')'
            return `((${values.join(', ')}) switch { var ${pattern} => (${expected})((${ps}) => { ${body} }) })`
          }
          const decls = aliases.map((alias, i) => `var ${alias} = ${values[i]};`)
          return `((${ps}) => { ${decls.join(' ')} ${body} })`
        } finally {
          this.captureAliases = saved
          this.localTypes = outer
          this.expressionTypes = undefined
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
    if (e.kind === 'unary' && e.op === '等待') {
      this.emittedAwait = true
      if (isYieldCall(e.operand) && !this.functions.has('让出') &&
          !this.localTypes.has('让出') && !this.memberTypes.has('让出')) {
        if (this.hotAsync) return 'await global::__Csay调度.Scope.Yield()'
        return this.terminalMain ? '__调度.让出()' : 'await global::System.Threading.Tasks.Task.Yield()'
      }
      let input = `(${this.expr(e.operand)} ?? throw new InvalidOperationException("等待的任务为空"))`
      if (this.waitLink) input = `(${this.waitLink}.检查${input})`
      if (this.hotAsync) return `await global::__Csay调度.Scope.Wait${input}`
      return this.terminalMain ? `__调度.等待${input}` : `await ${input}`
    }
    if (e.kind === 'assign') {
      if (e.value.kind === 'lambda') return `${this.expr(e.target)} ${e.op} ${this.statementValue(e.value)}`
      return this.assignText(e)
    }
    if (e.kind === 'call') {
      if (e.sequence === 'array' && e.callee.kind === 'member') {
        const target = this.expr(e.callee.target)
        const elem = this.listElement(e.callee.target)
        const last = e.callee.name === '删除' ? -1 : e.args.length - 1
        const args = e.args.map((arg, i) => this.arg(arg, i === last ? elem : 'int'))
        if (e.callee.name === '添加') args.unshift('int.MaxValue')
        const method = e.callee.name === '删除' ? '数组删除' : '数组插入'
        return `${target} = Csay运行时.${method}(${target}, ${args.join(', ')})`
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
      return this.decimalValue(this.expr(e), this.exprType(e))
    }
    const value = this.expr(e, type)
    return this.castForTarget(e, value, type)
  }

  private lambdaCaptures(e: Expr & { kind: 'lambda' }): string[] {
    return lambdaReferences(e).filter((name) => {
      if (this.iterationTypes.has(name) || this.localTypes.get(name, this.topTypes)) return true
      const type = this.topTypes.get(name) ?? this.memberTypes.get(name)
      return type !== undefined && this.resolveType(type).startsWith('List<')
    })
  }

  private statementValue(value: Expr, type?: string): string {
    let e = value
    while (e.kind === 'paren') e = e.expr
    if (e.kind !== 'lambda') return type ? this.initText(value, type) : this.expr(value)
    const captures = this.lambdaCaptures(e)
    if (captures.length === 0) return this.expr(e)
    // 数组增删会更换引用，在创建委托的语句处保存旧引用，不能等到委托执行时再读。
    const saved = this.captureAliases
    const previous = this.snapshotLambda
    this.captureAliases = new Map(saved)
    for (const name of captures) {
      const alias = `__cap${this.captureSeq++}`
      this.push(`var ${alias} = ${saved.get(name) ?? name};`)
      this.captureAliases.set(name, alias)
    }
    this.snapshotLambda = e
    try {
      return this.expr(e)
    } finally {
      this.snapshotLambda = previous
      this.captureAliases = saved
    }
  }

  private textPart(e: Expr, text: boolean): string {
    const value = this.expr(e)
    return text ? value : `Csay运行时.显示(${value})`
  }

  private assignText(e: Expr & { kind: 'assign' }): string {
    if (e.uint64) return `${this.expr(e.target)} ${e.op} unchecked((ulong)(${this.expr(e.value)}))`
    if (e.textConcat) return `${this.expr(e.target)} += ${this.textPart(e.value, e.textConcat === 'both')}`
    const targetType = this.exprType(e.target)
    if (targetType === 'Csay十进制') return `${this.expr(e.target)} ${e.op} ${this.initText(e.value, targetType)}`
    const type = e.op === '=' ? targetType : undefined
    const value = this.expr(e.value, type)
    const cast = this.castForTarget(e.value, value, type)
    return `${this.expr(e.target)} ${e.op} ${cast}`
  }

  private call(e: Expr & { kind: 'call' }): string {
    const code = this.renderCall(e)
    if (this.hotUnityMembers && code.startsWith('Unity运行时.')) {
      this.hotUnityMembers.add(code.slice('Unity运行时.'.length, code.indexOf('(')))
    }
    return code
  }

  private renderCall(e: Expr & { kind: 'call' }): string {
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
    // 语义层已解析继承、同名重载和参数名。直接按选中的声明生成，避免按实参数量猜测或二次生成 Lambda。
    const callee = e.callee
    if (e.overload !== undefined && (callee.kind === 'name' || callee.kind === 'member')) {
      const owner = e.methodOwner
      const signatures = owner
        ? this.methodSignatures(owner, callee.name)
        : callee.kind === 'name' ? this.functions.get(callee.name) : undefined
      const selected = signatures?.[e.overload]
      const bound = callee.boundMember
      if (selected && signatures && (bound || !(owner && (this.genericTypes.has(owner) || (this.unity && UNITY_PRELUDE_TYPES.has(owner)))))) {
        const params = bound?.params ? selected.params.map((p, i) => ({ ...p, type: bound.params![i] })) : selected.params
        const args = this.signatureArgs(e.args, params, signatures.length > 1)
        if (callee.kind === 'member') return this.emitMemberCall(callee, this.expr(callee.target), args, callee.name, bound?.type ?? selected.ret)
        const name = owner ? callee.name : this.unityFunctionNames.get(callee.name) ?? callee.name
        return `${name}(${args.join(', ')})`
      }
    }
    const fresh = this.fresh
    const emittedLambdas = this.emittedLambdas
    const group = e.callee.kind === 'name' && (e.callee.name === '全部完成' || e.callee.name === '任一完成') &&
      e.overload === undefined && !this.functions.has(e.callee.name) && !this.localTypes.has(e.callee.name) && !this.memberTypes.has(e.callee.name)
    const rendered = e.args.map((a) => {
      if (group) {
        while (a.kind === 'paren') a = a.expr
        if (a.kind === 'array') return `new[] { ${a.elems.map(x => this.expr(x)).join(', ')} }`
      }
      return this.arg(a)
    })
    let args = rendered
    const canReuse = () => fresh === this.fresh && emittedLambdas === this.emittedLambdas
    if (e.callee.kind === 'name') {
      if (this.hotEntry && ['输入', '询问', '退出', '运行命令', '运行命令输出'].includes(e.callee.name)) {
        throw new CSharpUnsupported(`${e.sourceFile ?? this.hotEntry}:${e.line}:${e.col}：热重载模块不能调用「${e.callee.name}」。请由游戏组件处理输入、退出和外部进程。`)
      }
      if (e.callee.name === '取可空值') return `Csay运行时.取可空值(${args[0]})`
      const signatures = this.functions.get(e.callee.name)
      if (!signatures && e.overload === undefined && !this.localTypes.has(e.callee.name) && !this.memberTypes.has(e.callee.name)) {
        switch (e.callee.name) {
          case '让出':
            this.emittedAwait = true
            return 'Csay运行时.让出()'
          case '延时':
            if (this.hotAsync) return `global::__Csay调度.Scope.Delay(${args.join(', ')})`
            return `Csay运行时.延时(${args.join(', ')})`
          case '全部完成': case '任一完成': case '限时等待': return `Csay运行时.${e.callee.name}(${args.join(', ')})`
          case '任务完成': return `(${args[0]} ?? throw new InvalidOperationException("任务为空")).IsCompleted`
          case '请求取消': return `Csay运行时.请求取消(${args[0]})`
          case '已取消': return `(${args[0]} ?? throw new InvalidOperationException("取消源为空")).IsCancellationRequested`
        }
      }
      const builtin = this.builtin(e.callee.name, args, e.args, canReuse() ? rendered : undefined)
      if (builtin !== null) return builtin
      return `${this.unityFunctionNames.get(e.callee.name) ?? e.callee.name}(${args.join(', ')})`
    }
    if (e.callee.kind === 'member') {
      const target = this.expr(e.callee.target)
      if (e.sequence === 'list') {
        if (e.callee.name === '插入') args[1] = this.arg(e.args[1], this.listElement(e.callee.target), args[1])
        return `Csay运行时.${e.callee.name}(${[target, ...args].join(', ')})`
      }
      if (e.textQuery) {
        const values = e.callee.name === '截取' ? args.map(a => `Csay运行时.文本位置(${a})`) : args
        return `Csay运行时.${e.callee.name}(${[target, ...values].join(', ')})`
      }
      if (e.listQuery) {
        const fold = e.callee.name === '归并'
        const elem = this.listQueryElement(e.callee.target, e.args[fold ? 1 : 0], fold ? 1 : 0)
        const output = e.typeArgs?.[0] === undefined ? undefined : this.resolveType(e.typeArgs[0])
        const typeArgs = elem !== undefined && output !== undefined ? `<${elem}, ${output}>` : ''
        if (fold && output !== undefined) args[0] = this.arg(e.args[0], output)
        const suffix = canQueryInPlace(e.args[fold ? 1 : 0]) ? '只读' : ''
        return `Csay运行时.${e.callee.name}${suffix}${typeArgs}(${[target, ...args].join(', ')})`
      }
      if (e.callee.csayType) return this.emitMemberCall(e.callee, target, args, e.callee.name, e.callee.csayType)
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
        if (['追加', '入队', '入栈', '含', '查找', '集合添加'].includes(e.callee.name))
          args[0] = this.arg(e.args[0], coll.slice(5, -1), args[0])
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
      if (this.unity) {
        const name = e.callee.name
        if (Object.hasOwn(unityCalls, name)) {
          const emit = unityCalls[name]
          return typeof emit === 'string' ? target + emit : emit(target, args)
        }
        if (Object.hasOwn(unityVectorCalls, name)) {
          const vectorType = this.exprType(e.callee.target) === 'Vector2' ? 'Vector2' : 'Vector3'
          return unityVectorCalls[name](target, args, vectorType)
        }
        if (name === '取精灵' && args.length === 0) return `${target}.sprite`
        if (name === '取精灵' && args.length === 1) return `${target}.GetSprite(${args[0]})`
        if (name === '添加爆炸力') {
          return `${target}.AddExplosionForce((float)(${args[0]}), ${args[1]}, (float)(${args[2]}), (float)(${args[3]}))`
        }
        if (name === '设局部位置和旋转') {
          return `${target}.localPosition = ${args[0]}; ${target}.localRotation = Quaternion.Euler(${args[1]})`
        }
        if (name === '插值') {
          if (this.exprType(e.callee.target) === 'Vector3') {
            return `UnityEngine.Vector3.Lerp(${target}, ${args[0]}, (float)(${args[1]}))`
          }
          if (this.exprType(e.callee.target) === 'Vector2') {
            return `UnityEngine.Vector2.Lerp(${target}, ${args[0]}, (float)(${args[1]}))`
          }
          return `Quaternion.Slerp(${target}, ${args[0]}, (float)(${args[1]}))`
        }
        if (name === '设位置和旋转') {
          return `${target}.SetPositionAndRotation(${args[0]}, Quaternion.Euler(${args[1]}))`
        }
        if (['取高度图宽度', '取高度图高度', '取高度图分辨率'].includes(name)) return `${target}.heightmapResolution`
      }
      return this.emitMemberCall(e.callee, target, args, this.memberName(e.callee.name))
    }
    return `${this.expr(e.callee)}(${args.join(', ')})`
  }

  private emitMemberCall(callee: Extract<Expr, { kind: 'member' }>, target: string, args: string[], name: string, ret?: TypeRef): string {
    const contract = callee.boundMember?.interfaceType
    if (contract) target = `((${this.resolveType(contract)})(${target}))`
    const raw = `${target}${callee.nullSafe === true ? '?.' : '.'}${name}(${args.join(', ')})`
    return callee.nullSafe === true ? this.nullSafe(raw, callee.name, ret) : raw
  }

  private builtin(name: string, args: string[], argExprs?: Expr[], rendered?: string[]): string | null {
    if (ERRORS[name] !== undefined) return `new ${ERRORS[name]}(${args.join(', ')})`
    switch (name) {
      case '打印': {
        const line = args.map(arg => `Csay运行时.显示(${arg})`).join(' + " " + ')
        return this.unity ? `UnityEngine.Debug.Log(${line || '""'})` : `Console.WriteLine(${line})`
      }

      case '断言':
        return `Csay运行时.断言(${args.join(', ')})`
      case '输入':
      case '询问':
        return `Csay运行时.询问(${args.join(', ')})`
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
        if (argExprs && this.exprType(argExprs[0]) === 'Csay十进制') return `Csay十进制.向下取整(${args[0]})`
        return `Math.Floor(${args[0]})`
      case '向上取整':
        if (argExprs && this.exprType(argExprs[0]) === 'Csay十进制') return `Csay十进制.向上取整(${args[0]})`
        return `Math.Ceiling(${args[0]})`
      case '截断':
        if (argExprs && this.exprType(argExprs[0]) === 'Csay十进制') return `Csay十进制.截断(${args[0]})`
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
        if (argExprs && this.exprType(argExprs[0]) === 'Csay十进制') return `Csay十进制.四舍五入(${args[0]})`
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
      case 'JSON取值': case 'JSON取原文':
        return `Csay运行时.${name}(${args[0]}, ${args[1]})`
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
      case '命令行参数':
        return 'Csay运行时.命令行参数()'
      case '回收':
        return 'GC.Collect()'
      case '内存字节数':
        return '(int)GC.GetTotalMemory(false)'
      case '内存块数':
        return '(int)(GC.GetTotalMemory(false) / 1024)'
      case '退出':
        return `Environment.Exit(${args[0] ?? '0'})`
      default:
        return null
    }
  }

  private memberType(member: Extract<Expr, { kind: 'member' }>): TypeRef | undefined {
    return member.csayType ?? member.unityAlias?.type ?? this.memberTypes.get(member.name)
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
      case 'int': return PRIM[integerLiteralType(first.text) ?? '整数']
      case 'float': return 'double'
      case 'string': return 'string'
      case 'char': return 'char'
      case 'bool': return 'bool'
      case 'new': return this.resolveType(first.type)
      case 'array': {
        const inner = first.elems.length > 0 ? this.arrayElemType(first.elems[0]) : null
        return inner === null ? null : `List<${inner}>`
      }
      default: return this.exprType(first) ?? null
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

  // 取表或条目的两个泛型实参，跳过嵌套泛型里的逗号。
  private mapPart(type: string, key = false): string | undefined {
    const inner = type.slice(type.indexOf('<') + 1, -1)
    let depth = 0
    for (let i = 0; i < inner.length; i++) {
      if (inner[i] === '<') depth++
      else if (inner[i] === '>') depth--
      else if (inner[i] === ',' && depth === 0) return (key ? inner.slice(0, i) : inner.slice(i + 1)).trim()
    }
  }

  private inferExprType(target: Expr): string | undefined {
    if (target.kind === 'value') return this.setterType
    if ((target.kind === 'member' || target.kind === 'name') && target.boundMember)
      return this.resolveType(target.boundMember.type)
    if (target.kind === 'call' && (target.callee.kind === 'member' || target.callee.kind === 'name') && target.callee.boundMember)
      return this.resolveType(target.callee.boundMember.type)
    if ((target.kind === 'binary' || target.kind === 'assign') && target.uint64)
      return ['==', '!=', '<', '<=', '>', '>='].includes(target.op) ? 'bool' : 'ulong'
    if ((target.kind === 'binary' || target.kind === 'assign') && target.textConcat) return 'string'
    if (target.kind === 'unary' && target.op === '等待') {
      const type = this.exprType(target.operand)
      return type?.startsWith('global::System.Threading.Tasks.Task<') ? type.slice(type.indexOf('<') + 1, -1) : undefined
    }
    if (target.kind === 'int') return PRIM[integerLiteralType(target.text) ?? '整数']
    if (target.kind === 'float') return 'double'
    if (target.kind === 'string') return 'string'
    let type: TypeRef | undefined
    if (target.kind === 'name' && this.iterationTypes.has(target.name)) return this.iterationTypes.get(target.name)
    if (target.kind === 'name') type = this.localTypes.get(target.name) ?? this.memberTypes.get(target.name)
    else if (target.kind === 'member') {
      if (target.name === '键' || target.name === '值') {
        const owner = this.exprType(target.target)
        if (owner?.startsWith('Csay运行时.表条目<')) return this.mapPart(owner, target.name === '键')
      }
      type = this.memberType(target)
    } else if (target.kind === 'call') {
      if (target.methodOwner && target.overload !== undefined && (target.callee.kind === 'member' || target.callee.kind === 'name')) {
        const method = this.methodSignatures(target.methodOwner, target.callee.name)?.[target.overload]
        if (method) return this.resolveType(method.ret)
      }
      if (target.callee.kind === 'member') {
        if (target.callee.name === '条目' || target.callee.name === '取值') {
          const map = this.exprType(target.callee.target)
          if (map?.startsWith('Dictionary<')) return target.callee.name === '条目'
            ? `List<Csay运行时.表条目${map.slice('Dictionary'.length)}>` : this.mapPart(map)
        }
        if (target.callee.name === '切片') {
          const source = this.exprType(target.callee.target)
          if (source?.startsWith('List<')) return source
        }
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
        type = this.memberType(target.callee)
      }
      else if (target.callee.kind === 'name') {
        const callable = this.localTypes.get(target.callee.name) ?? this.memberTypes.get(target.callee.name)
        if (callable?.kind === 'named') {
          const signature = builtinCallable(callable, this.typeKind.has(callable.name))
          if (signature) return this.resolveType(signature.ret)
        }
        const name = target.callee.name
        const signatures = this.functions.get(name)
        const ret = signatures?.[target.overload ?? 0]?.ret
        if (ret && (target.overload !== undefined || signatures?.length === 1)) return this.resolveType(ret)
        if (!callable && !signatures && target.overload === undefined) {
          const task = 'global::System.Threading.Tasks.Task'
          if (name === '延时' || name === '让出') return task
          if (name === '限时等待' && target.args.length) return this.exprType(target.args[0])
          if (name === 'JSON解析') return 'Dictionary<string, string>'
          if (name === '命令行参数') return 'List<string>'
          if (name === '输入' || name === '询问') return 'string'
          if (name === 'JSON字符串' || name === 'JSON取值' || name === 'JSON取原文' || name === 'JSON序列化' || name === 'JSON设置') return 'string'
          if ((name === '全部完成' || name === '任一完成') && target.args.length === 1) {
            let arg = target.args[0]
            while (arg.kind === 'paren') arg = arg.expr
            const element = arg.kind === 'array' ? (arg.elems.length ? this.exprType(arg.elems[0]) : undefined)
              : this.exprType(arg)?.slice(5, -1)
            if (element?.startsWith(task)) {
              if (name === '任一完成') return `${task}<${element}>`
              return element === task ? task : `${task}<List${element.slice(task.length)}>`
            }
          }
        }
        if (target.callee.name === '取可空值' && target.args[0] !== undefined) {
          return this.exprType(target.args[0])?.replace(/\?$/, '')
        }
        if (target.callee.name === '绝对值' && target.args[0] && this.exprType(target.args[0]) === 'Csay十进制') return 'Csay十进制'
        if ((target.callee.name === '最大' || target.callee.name === '最小') &&
            target.args.some((a) => this.exprType(a) === 'Csay十进制')) return 'Csay十进制'
        type = this.memberTypes.get(target.callee.name)
      }
    } else if (target.kind === 'index') {
      if (target.sequence === 'text') return 'string'
      const container = this.exprType(target.target)
      if (container?.startsWith('List<')) return container.slice(5, -1)
      if (container?.startsWith('Dictionary<')) return this.mapPart(container)
      if (container === 'string') return 'string'
      if (target.target.kind === 'array') return this.listElement(target.target)
    } else if (target.kind === 'binary') {
      if (target.op === '是') return 'bool'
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

  private listElement(target: Expr): string | undefined {
    while (target.kind === 'paren') target = target.expr
    if (target.kind === 'array' && target.elems.length) return this.arrayElemType(target.elems[0]) ?? undefined
    const source = target.kind === 'new' ? this.resolveType(target.type) : this.collectionType(target)
    return source?.startsWith('List<') ? source.slice(5, -1) : undefined
  }

  private listQueryElement(target: Expr, callback: Expr, paramIndex = 0): string | undefined {
    const element = this.listElement(target)
    if (element !== undefined) return element
    while (callback.kind === 'paren') callback = callback.expr
    if (callback.kind === 'lambda') return this.resolveType(callback.params[paramIndex].type)
    if (callback.kind === 'name') {
      const param = this.functions.get(callback.name)?.[0]?.params[paramIndex]
      return param === undefined ? undefined : this.resolveType(param.type)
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
