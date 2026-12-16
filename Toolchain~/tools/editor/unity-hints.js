// 由 tools/生成Unity补全.mjs 从 src/unity-prelude.ts 生成，不要手改。
var UNITY_TYPE_MEMBERS = {
  "游戏对象": [
    {
      "kind": "method",
      "name": "设为激活",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取变换",
      "ret": "变换",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取名称",
      "ret": "文本",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设名称",
      "ret": "无",
      "params": "文本 值"
    },
    {
      "kind": "method",
      "name": "取标签",
      "ret": "文本",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设标签",
      "ret": "无",
      "params": "文本 值"
    },
    {
      "kind": "method",
      "name": "取激活",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取层级激活",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取层",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设层",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取静态",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设静态",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取实例ID",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取实体ID",
      "ret": "无符号长整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "按名称查找子对象",
      "ret": "游戏对象",
      "params": "文本 名称"
    },
    {
      "kind": "method",
      "name": "比较标签",
      "ret": "真假",
      "params": "文本 标签"
    },
    {
      "kind": "method",
      "name": "销毁",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "发送消息",
      "ret": "无",
      "params": "文本 方法"
    },
    {
      "kind": "method",
      "name": "发送消息上",
      "ret": "无",
      "params": "文本 方法"
    },
    {
      "kind": "method",
      "name": "广播消息",
      "ret": "无",
      "params": "文本 方法"
    },
    {
      "kind": "method",
      "name": "取刚体",
      "ret": "刚体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取恒定力",
      "ret": "恒定力",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取关节体",
      "ret": "关节体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取细节层次组",
      "ret": "细节层次组",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取碰撞体",
      "ret": "碰撞体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取网格碰撞体",
      "ret": "网格碰撞体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取格网",
      "ret": "格网",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取瓦片地图",
      "ret": "瓦片地图",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取瓦片地图渲染器",
      "ret": "瓦片地图渲染器",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取瓦片地图碰撞体",
      "ret": "瓦片地图碰撞体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取盒碰撞体",
      "ret": "盒碰撞体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取球碰撞体",
      "ret": "球碰撞体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取胶囊碰撞体",
      "ret": "胶囊碰撞体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取轮碰撞体",
      "ret": "轮碰撞体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取关节",
      "ret": "关节",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取铰链关节",
      "ret": "铰链关节",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取弹簧关节",
      "ret": "弹簧关节",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取固定关节",
      "ret": "固定关节",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取角色关节",
      "ret": "角色关节",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取可配置关节",
      "ret": "可配置关节",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取关节2D",
      "ret": "关节2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取距离关节2D",
      "ret": "距离关节2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取弹簧关节2D",
      "ret": "弹簧关节2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取铰链关节2D",
      "ret": "铰链关节2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取滑动关节2D",
      "ret": "滑动关节2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取车轮关节2D",
      "ret": "车轮关节2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取固定关节2D",
      "ret": "固定关节2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取渲染器",
      "ret": "渲染器",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取网格过滤器",
      "ret": "网格过滤器",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取网格渲染器",
      "ret": "网格渲染器",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取蒙皮网格渲染器",
      "ret": "蒙皮网格渲染器",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取布料",
      "ret": "布料",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取反射探针组件",
      "ret": "反射探针",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取画布渲染器",
      "ret": "画布渲染器",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取动画器",
      "ret": "动画器",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取音源",
      "ret": "音源",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取精灵渲染器",
      "ret": "精灵渲染器",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取粒子系统",
      "ret": "粒子系统",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取线段渲染器",
      "ret": "线段渲染器",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取轨迹渲染器",
      "ret": "轨迹渲染器",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取角色控制器",
      "ret": "角色控制器",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取导航代理",
      "ret": "导航代理",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取导航障碍",
      "ret": "导航障碍",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取地形",
      "ret": "地形",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取地形碰撞体",
      "ret": "地形碰撞体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取风区",
      "ret": "风区",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取天空盒",
      "ret": "天空盒",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取刚体2D",
      "ret": "刚体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取灯光",
      "ret": "灯光",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取画布组",
      "ret": "画布组",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取画布",
      "ret": "画布",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取画布缩放器",
      "ret": "画布缩放器",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取矩形变换",
      "ret": "矩形变换",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取布局元素",
      "ret": "布局元素",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取网格布局组",
      "ret": "网格布局组",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取垂直布局组",
      "ret": "垂直布局组",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取水平布局组",
      "ret": "水平布局组",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取内容尺寸适配器",
      "ret": "内容尺寸适配器",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取宽高比适配器",
      "ret": "宽高比适配器",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取图形射线投射器",
      "ret": "图形射线投射器",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取碰撞体2D",
      "ret": "碰撞体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取盒碰撞体2D",
      "ret": "盒碰撞体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取圆碰撞体2D",
      "ret": "圆碰撞体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取边碰撞体2D",
      "ret": "边碰撞体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取胶囊碰撞体2D",
      "ret": "胶囊碰撞体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取多边形碰撞体2D",
      "ret": "多边形碰撞体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取复合碰撞体2D",
      "ret": "复合碰撞体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取效应器2D",
      "ret": "效应器2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取平台效应器2D",
      "ret": "平台效应器2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取区域效应器2D",
      "ret": "区域效应器2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取点效应器2D",
      "ret": "点效应器2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取浮力效应器2D",
      "ret": "浮力效应器2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取表面效应器2D",
      "ret": "表面效应器2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取文本组件",
      "ret": "文本组件",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取文本网格",
      "ret": "文本网格",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取按钮组件",
      "ret": "按钮",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取遮罩组件",
      "ret": "遮罩",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取矩形遮罩组件",
      "ret": "矩形遮罩",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取图像",
      "ret": "图像",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取原始图像",
      "ret": "原始图像",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取视频播放器",
      "ret": "视频播放器",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取排序组",
      "ret": "排序组",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取阴影组件",
      "ret": "阴影",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取轮廓组件",
      "ret": "轮廓",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取滑动条",
      "ret": "滑动条",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取输入框",
      "ret": "输入框",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取开关",
      "ret": "开关",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取下拉框",
      "ret": "下拉框",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取滚动条",
      "ret": "滚动条",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取开关组",
      "ret": "开关组",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取滚动视图",
      "ret": "滚动视图",
      "params": ""
    }
  ],
  "音频片段": [],
  "字体": [
    {
      "kind": "method",
      "name": "取字号",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设字号",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取行高",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取动态字体",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设动态字体",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取材质",
      "ret": "材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设材质",
      "ret": "无",
      "params": "材质 值"
    }
  ],
  "渐变": [
    {
      "kind": "method",
      "name": "求值",
      "ret": "颜色",
      "params": "浮点数 时间"
    },
    {
      "kind": "method",
      "name": "取颜色键数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设颜色键",
      "ret": "无",
      "params": "列表<颜色> 颜色, 列表<浮点数> 时间"
    },
    {
      "kind": "method",
      "name": "取颜色键颜色",
      "ret": "颜色",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "取颜色键时间",
      "ret": "浮点数",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "取透明键数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设透明键",
      "ret": "无",
      "params": "列表<浮点数> 透明, 列表<浮点数> 时间"
    },
    {
      "kind": "method",
      "name": "取透明键透明",
      "ret": "浮点数",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "取透明键时间",
      "ret": "浮点数",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "取渐变模式",
      "ret": "渐变模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设渐变模式",
      "ret": "无",
      "params": "渐变模式 值"
    }
  ],
  "图像": [
    {
      "kind": "method",
      "name": "取颜色",
      "ret": "颜色",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设颜色",
      "ret": "无",
      "params": "颜色 值"
    },
    {
      "kind": "method",
      "name": "取可遮罩",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设可遮罩",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取射线目标",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设射线目标",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取材质",
      "ret": "材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设材质",
      "ret": "无",
      "params": "材质 值"
    },
    {
      "kind": "method",
      "name": "取填充量",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设填充量",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取图像精灵",
      "ret": "精灵",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设图像精灵",
      "ret": "无",
      "params": "精灵 值"
    },
    {
      "kind": "method",
      "name": "取覆盖精灵",
      "ret": "精灵",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设覆盖精灵",
      "ret": "无",
      "params": "精灵 值"
    },
    {
      "kind": "method",
      "name": "取透明度命中阈值",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设透明度命中阈值",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取保持比例",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设保持比例",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取图像类型",
      "ret": "图像类型",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设图像类型",
      "ret": "无",
      "params": "图像类型 值"
    },
    {
      "kind": "method",
      "name": "取填充方法",
      "ret": "图像填充方法",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设填充方法",
      "ret": "无",
      "params": "图像填充方法 值"
    },
    {
      "kind": "method",
      "name": "取填充原点",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设填充原点",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取填充顺时针",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设填充顺时针",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取填充中心",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设填充中心",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取像素每单位倍数",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设像素每单位倍数",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取使用精灵网格",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用精灵网格",
      "ret": "无",
      "params": "真假 值"
    }
  ],
  "原始图像": [
    {
      "kind": "method",
      "name": "取纹理",
      "ret": "纹理",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设纹理",
      "ret": "无",
      "params": "纹理 值"
    },
    {
      "kind": "method",
      "name": "取可遮罩",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设可遮罩",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取UV矩形",
      "ret": "矩形",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设UV矩形",
      "ret": "无",
      "params": "矩形 值"
    },
    {
      "kind": "method",
      "name": "取颜色",
      "ret": "颜色",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设颜色",
      "ret": "无",
      "params": "颜色 值"
    },
    {
      "kind": "method",
      "name": "取射线目标",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设射线目标",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取材质",
      "ret": "材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设材质",
      "ret": "无",
      "params": "材质 值"
    }
  ],
  "阴影": [
    {
      "kind": "method",
      "name": "取效果颜色",
      "ret": "颜色",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设效果颜色",
      "ret": "无",
      "params": "颜色 值"
    },
    {
      "kind": "method",
      "name": "取可遮罩",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设可遮罩",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取效果距离",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设效果距离",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取使用图形透明度",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用图形透明度",
      "ret": "无",
      "params": "真假 值"
    }
  ],
  "轮廓": [
    {
      "kind": "method",
      "name": "取效果颜色",
      "ret": "颜色",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设效果颜色",
      "ret": "无",
      "params": "颜色 值"
    },
    {
      "kind": "method",
      "name": "取可遮罩",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设可遮罩",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取效果距离",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设效果距离",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取使用图形透明度",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用图形透明度",
      "ret": "无",
      "params": "真假 值"
    }
  ],
  "矩形": [
    {
      "kind": "method",
      "name": "取X",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取Y",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取宽",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取高",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设X",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "设Y",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "设宽",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "设高",
      "ret": "无",
      "params": "浮点数 值"
    }
  ],
  "分辨率": [
    {
      "kind": "method",
      "name": "取宽",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取高",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取刷新率",
      "ret": "整数",
      "params": ""
    }
  ],
  "滑动条": [
    {
      "kind": "method",
      "name": "取当前值",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设当前值",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取最小值",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设最小值",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取最大值",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设最大值",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取整数",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设整数",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取标准化值",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设标准化值",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取可交互",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设可交互",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取方向",
      "ret": "滑动方向",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设方向",
      "ret": "无",
      "params": "滑动方向 值"
    },
    {
      "kind": "method",
      "name": "取导航模式",
      "ret": "导航模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设导航模式",
      "ret": "无",
      "params": "导航模式 值"
    },
    {
      "kind": "method",
      "name": "取填充矩形",
      "ret": "矩形变换",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设填充矩形",
      "ret": "无",
      "params": "矩形变换 值"
    },
    {
      "kind": "method",
      "name": "取把手矩形",
      "ret": "矩形变换",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设把手矩形",
      "ret": "无",
      "params": "矩形变换 值"
    },
    {
      "kind": "method",
      "name": "绑定变化",
      "ret": "无",
      "params": "浮点事件 回调"
    },
    {
      "kind": "method",
      "name": "清除变化",
      "ret": "无",
      "params": ""
    }
  ],
  "输入框": [
    {
      "kind": "method",
      "name": "取文本",
      "ret": "文本",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设文本",
      "ret": "无",
      "params": "文本 值"
    },
    {
      "kind": "method",
      "name": "取可交互",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设可交互",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取导航模式",
      "ret": "导航模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设导航模式",
      "ret": "无",
      "params": "导航模式 值"
    },
    {
      "kind": "method",
      "name": "取内容类型",
      "ret": "输入框内容类型",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设内容类型",
      "ret": "无",
      "params": "输入框内容类型 值"
    },
    {
      "kind": "method",
      "name": "取行类型",
      "ret": "输入框行类型",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设行类型",
      "ret": "无",
      "params": "输入框行类型 值"
    },
    {
      "kind": "method",
      "name": "取只读",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设只读",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取字符限制",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设字符限制",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取光标位置",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设光标位置",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取选择起点",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设选择起点",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取选择终点",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设选择终点",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "激活输入框",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取消输入框",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取光标闪烁速度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设光标闪烁速度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取光标宽度",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设光标宽度",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取光标颜色",
      "ret": "颜色",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设光标颜色",
      "ret": "无",
      "params": "颜色 值"
    },
    {
      "kind": "method",
      "name": "取自定义光标颜色",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设自定义光标颜色",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取选择颜色",
      "ret": "颜色",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设选择颜色",
      "ret": "无",
      "params": "颜色 值"
    },
    {
      "kind": "method",
      "name": "取输入文本组件",
      "ret": "文本组件",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设输入文本组件",
      "ret": "无",
      "params": "文本组件 值"
    },
    {
      "kind": "method",
      "name": "绑定结束编辑",
      "ret": "无",
      "params": "文本事件 回调"
    },
    {
      "kind": "method",
      "name": "清除结束编辑",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "绑定变化",
      "ret": "无",
      "params": "文本事件 回调"
    },
    {
      "kind": "method",
      "name": "清除变化",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "绑定提交",
      "ret": "无",
      "params": "文本事件 回调"
    },
    {
      "kind": "method",
      "name": "清除提交",
      "ret": "无",
      "params": ""
    }
  ],
  "文本网格": [
    {
      "kind": "method",
      "name": "取文本",
      "ret": "文本",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设文本",
      "ret": "无",
      "params": "文本 值"
    },
    {
      "kind": "method",
      "name": "取字号",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设字号",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取字符大小",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设字符大小",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取行距",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设行距",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取偏移Z",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设偏移Z",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取锚点",
      "ret": "文本对齐",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设锚点",
      "ret": "无",
      "params": "文本对齐 值"
    },
    {
      "kind": "method",
      "name": "取文本网格对齐",
      "ret": "文本网格对齐",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设文本网格对齐",
      "ret": "无",
      "params": "文本网格对齐 值"
    },
    {
      "kind": "method",
      "name": "取网格富文本",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设网格富文本",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取字体",
      "ret": "字体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设字体",
      "ret": "无",
      "params": "字体 值"
    }
  ],
  "文本组件": [
    {
      "kind": "method",
      "name": "取文本",
      "ret": "文本",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设文本",
      "ret": "无",
      "params": "文本 值"
    },
    {
      "kind": "method",
      "name": "取颜色",
      "ret": "颜色",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设颜色",
      "ret": "无",
      "params": "颜色 值"
    },
    {
      "kind": "method",
      "name": "取可遮罩",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设可遮罩",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取字号",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设字号",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取富文本",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设富文本",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取对齐",
      "ret": "文本对齐",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设对齐",
      "ret": "无",
      "params": "文本对齐 值"
    },
    {
      "kind": "method",
      "name": "取按几何对齐",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设按几何对齐",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取字体样式",
      "ret": "字体样式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设字体样式",
      "ret": "无",
      "params": "字体样式 值"
    },
    {
      "kind": "method",
      "name": "取行距",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设行距",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取水平溢出",
      "ret": "水平溢出",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设水平溢出",
      "ret": "无",
      "params": "水平溢出 值"
    },
    {
      "kind": "method",
      "name": "取垂直溢出",
      "ret": "垂直溢出",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设垂直溢出",
      "ret": "无",
      "params": "垂直溢出 值"
    },
    {
      "kind": "method",
      "name": "取最佳适配",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设最佳适配",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取最小字号",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设最小字号",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取最大字号",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设最大字号",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取字体",
      "ret": "字体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设字体",
      "ret": "无",
      "params": "字体 值"
    },
    {
      "kind": "method",
      "name": "取材质",
      "ret": "材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设材质",
      "ret": "无",
      "params": "材质 值"
    }
  ],
  "按钮": [
    {
      "kind": "method",
      "name": "取可交互",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设可交互",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取导航模式",
      "ret": "导航模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设导航模式",
      "ret": "无",
      "params": "导航模式 值"
    },
    {
      "kind": "method",
      "name": "取过渡",
      "ret": "选择过渡",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设过渡",
      "ret": "无",
      "params": "选择过渡 值"
    },
    {
      "kind": "method",
      "name": "取正常颜色",
      "ret": "颜色",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设正常颜色",
      "ret": "无",
      "params": "颜色 值"
    },
    {
      "kind": "method",
      "name": "取高亮颜色",
      "ret": "颜色",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设高亮颜色",
      "ret": "无",
      "params": "颜色 值"
    },
    {
      "kind": "method",
      "name": "取按下颜色",
      "ret": "颜色",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设按下颜色",
      "ret": "无",
      "params": "颜色 值"
    },
    {
      "kind": "method",
      "name": "取选中颜色",
      "ret": "颜色",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设选中颜色",
      "ret": "无",
      "params": "颜色 值"
    },
    {
      "kind": "method",
      "name": "取禁用颜色",
      "ret": "颜色",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设禁用颜色",
      "ret": "无",
      "params": "颜色 值"
    },
    {
      "kind": "method",
      "name": "取颜色倍数",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设颜色倍数",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取按钮图像",
      "ret": "图像",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设按钮图像",
      "ret": "无",
      "params": "图像 值"
    },
    {
      "kind": "method",
      "name": "取按钮高亮精灵",
      "ret": "精灵",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设按钮高亮精灵",
      "ret": "无",
      "params": "精灵 值"
    },
    {
      "kind": "method",
      "name": "取按钮按下精灵",
      "ret": "精灵",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设按钮按下精灵",
      "ret": "无",
      "params": "精灵 值"
    },
    {
      "kind": "method",
      "name": "取按钮选中精灵",
      "ret": "精灵",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设按钮选中精灵",
      "ret": "无",
      "params": "精灵 值"
    },
    {
      "kind": "method",
      "name": "取按钮禁用精灵",
      "ret": "精灵",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设按钮禁用精灵",
      "ret": "无",
      "params": "精灵 值"
    },
    {
      "kind": "method",
      "name": "取按钮正常触发器",
      "ret": "文本",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设按钮正常触发器",
      "ret": "无",
      "params": "文本 值"
    },
    {
      "kind": "method",
      "name": "取按钮高亮触发器",
      "ret": "文本",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设按钮高亮触发器",
      "ret": "无",
      "params": "文本 值"
    },
    {
      "kind": "method",
      "name": "取按钮按下触发器",
      "ret": "文本",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设按钮按下触发器",
      "ret": "无",
      "params": "文本 值"
    },
    {
      "kind": "method",
      "name": "取按钮选中触发器",
      "ret": "文本",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设按钮选中触发器",
      "ret": "无",
      "params": "文本 值"
    },
    {
      "kind": "method",
      "name": "取按钮禁用触发器",
      "ret": "文本",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设按钮禁用触发器",
      "ret": "无",
      "params": "文本 值"
    },
    {
      "kind": "method",
      "name": "绑定点击",
      "ret": "无",
      "params": "点击事件 回调"
    },
    {
      "kind": "method",
      "name": "清除点击",
      "ret": "无",
      "params": ""
    }
  ],
  "遮罩": [
    {
      "kind": "method",
      "name": "取显示遮罩图形",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设显示遮罩图形",
      "ret": "无",
      "params": "真假 值"
    }
  ],
  "矩形遮罩": [
    {
      "kind": "method",
      "name": "取遮罩内边距",
      "ret": "向量4",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设遮罩内边距",
      "ret": "无",
      "params": "向量4 值"
    }
  ],
  "开关": [
    {
      "kind": "method",
      "name": "取选中",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设选中",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取可交互",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设可交互",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取导航模式",
      "ret": "导航模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设导航模式",
      "ret": "无",
      "params": "导航模式 值"
    },
    {
      "kind": "method",
      "name": "取组",
      "ret": "开关组",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设组",
      "ret": "无",
      "params": "开关组 值"
    },
    {
      "kind": "method",
      "name": "取开关图形",
      "ret": "图像",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设开关图形",
      "ret": "无",
      "params": "图像 值"
    },
    {
      "kind": "method",
      "name": "取开关过渡",
      "ret": "开关过渡",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设开关过渡",
      "ret": "无",
      "params": "开关过渡 值"
    },
    {
      "kind": "method",
      "name": "绑定变化",
      "ret": "无",
      "params": "真假事件 回调"
    },
    {
      "kind": "method",
      "name": "清除变化",
      "ret": "无",
      "params": ""
    }
  ],
  "开关组": [
    {
      "kind": "method",
      "name": "取允许关闭所有",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设允许关闭所有",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取活动数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取活动开关",
      "ret": "列表<开关>",
      "params": ""
    }
  ],
  "下拉框": [
    {
      "kind": "method",
      "name": "取选中项",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设选中项",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取选项数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取当前选项文本",
      "ret": "文本",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取选项文本",
      "ret": "文本",
      "params": "整数 下标"
    },
    {
      "kind": "method",
      "name": "设选项文本",
      "ret": "无",
      "params": "整数 下标, 文本 值"
    },
    {
      "kind": "method",
      "name": "添加选项",
      "ret": "无",
      "params": "文本 值"
    },
    {
      "kind": "method",
      "name": "清空选项",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "刷新选项",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取标题文本",
      "ret": "文本",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设标题文本",
      "ret": "无",
      "params": "文本 值"
    },
    {
      "kind": "method",
      "name": "取选项文本组件",
      "ret": "文本组件",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设选项文本组件",
      "ret": "无",
      "params": "文本组件 值"
    },
    {
      "kind": "method",
      "name": "取选项图像组件",
      "ret": "图像",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设选项图像组件",
      "ret": "无",
      "params": "图像 值"
    },
    {
      "kind": "method",
      "name": "取选项图像",
      "ret": "精灵",
      "params": "整数 下标"
    },
    {
      "kind": "method",
      "name": "添加选项图标",
      "ret": "无",
      "params": "文本 值, 精灵 图标"
    },
    {
      "kind": "method",
      "name": "取模板",
      "ret": "矩形变换",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设模板",
      "ret": "无",
      "params": "矩形变换 值"
    },
    {
      "kind": "method",
      "name": "取标题图像",
      "ret": "图像",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设标题图像",
      "ret": "无",
      "params": "图像 值"
    },
    {
      "kind": "method",
      "name": "取淡入速度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设淡入速度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "显示",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "隐藏",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取可交互",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设可交互",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取导航模式",
      "ret": "导航模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设导航模式",
      "ret": "无",
      "params": "导航模式 值"
    },
    {
      "kind": "method",
      "name": "绑定变化",
      "ret": "无",
      "params": "整数事件 回调"
    },
    {
      "kind": "method",
      "name": "清除变化",
      "ret": "无",
      "params": ""
    }
  ],
  "滚动条": [
    {
      "kind": "method",
      "name": "取当前值",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设当前值",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取把手大小",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设把手大小",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取步数",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设步数",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取可交互",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设可交互",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取导航模式",
      "ret": "导航模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设导航模式",
      "ret": "无",
      "params": "导航模式 值"
    },
    {
      "kind": "method",
      "name": "取方向",
      "ret": "滚动条方向",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设方向",
      "ret": "无",
      "params": "滚动条方向 值"
    },
    {
      "kind": "method",
      "name": "取把手矩形",
      "ret": "矩形变换",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设把手矩形",
      "ret": "无",
      "params": "矩形变换 值"
    },
    {
      "kind": "method",
      "name": "绑定变化",
      "ret": "无",
      "params": "浮点事件 回调"
    },
    {
      "kind": "method",
      "name": "清除变化",
      "ret": "无",
      "params": ""
    }
  ],
  "滚动视图": [
    {
      "kind": "method",
      "name": "取水平",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设水平",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取垂直",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设垂直",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取水平位置",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设水平位置",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取垂直位置",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设垂直位置",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取内容",
      "ret": "矩形变换",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设内容",
      "ret": "无",
      "params": "矩形变换 值"
    },
    {
      "kind": "method",
      "name": "取视口",
      "ret": "矩形变换",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设视口",
      "ret": "无",
      "params": "矩形变换 值"
    },
    {
      "kind": "method",
      "name": "取视图矩形",
      "ret": "矩形变换",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取自动隐藏滚动条",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设自动隐藏滚动条",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取水平滚动条",
      "ret": "滚动条",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设水平滚动条",
      "ret": "无",
      "params": "滚动条 值"
    },
    {
      "kind": "method",
      "name": "取垂直滚动条",
      "ret": "滚动条",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设垂直滚动条",
      "ret": "无",
      "params": "滚动条 值"
    },
    {
      "kind": "method",
      "name": "取滚动条间距",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设滚动条间距",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取惯性",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设惯性",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取减速",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设减速",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取弹性",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设弹性",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取滚动敏感度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设滚动敏感度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取移动类型",
      "ret": "滚动类型",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设移动类型",
      "ret": "无",
      "params": "滚动类型 值"
    },
    {
      "kind": "method",
      "name": "取标准化位置",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设标准化位置",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取滚动速度",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "停止滚动",
      "ret": "无",
      "params": ""
    }
  ],
  "场景加载": [
    {
      "kind": "method",
      "name": "取进度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取完成",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取允许场景激活",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设允许场景激活",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取加载优先级",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设加载优先级",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "允许激活",
      "ret": "无",
      "params": ""
    }
  ],
  "射线": [
    {
      "kind": "method",
      "name": "取起点",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取方向",
      "ret": "向量3",
      "params": ""
    }
  ],
  "相机": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "屏幕转世界",
      "ret": "向量3",
      "params": "向量3 位置"
    },
    {
      "kind": "method",
      "name": "世界转屏幕",
      "ret": "向量3",
      "params": "向量3 位置"
    },
    {
      "kind": "method",
      "name": "屏幕射线",
      "ret": "射线",
      "params": "向量3 屏幕位置"
    },
    {
      "kind": "method",
      "name": "视口转世界",
      "ret": "向量3",
      "params": "向量3 位置"
    },
    {
      "kind": "method",
      "name": "世界转视口",
      "ret": "向量3",
      "params": "向量3 位置"
    },
    {
      "kind": "method",
      "name": "视口转屏幕",
      "ret": "向量3",
      "params": "向量3 位置"
    },
    {
      "kind": "method",
      "name": "屏幕转视口",
      "ret": "向量3",
      "params": "向量3 位置"
    },
    {
      "kind": "method",
      "name": "取视野",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设视野",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取正交",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设正交",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取正交尺寸",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设正交尺寸",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取背景色",
      "ret": "颜色",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设背景色",
      "ret": "无",
      "params": "颜色 值"
    },
    {
      "kind": "method",
      "name": "取深度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设深度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取近裁剪",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设近裁剪",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取远裁剪",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设远裁剪",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取宽高比",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设相机宽高比",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取相机目标显示",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设相机目标显示",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取像素宽度",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取像素高度",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取遮罩",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设遮罩",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取清除标志",
      "ret": "相机清除",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设清除标志",
      "ret": "无",
      "params": "相机清除 值"
    },
    {
      "kind": "method",
      "name": "取视口矩形",
      "ret": "矩形",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设视口矩形",
      "ret": "无",
      "params": "矩形 值"
    },
    {
      "kind": "method",
      "name": "取目标纹理",
      "ret": "渲染纹理",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设目标纹理",
      "ret": "无",
      "params": "渲染纹理 值"
    },
    {
      "kind": "method",
      "name": "取允许HDR",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设允许HDR",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取允许MSAA",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设允许MSAA",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取使用遮挡剔除",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用遮挡剔除",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取深度纹理模式",
      "ret": "深度纹理模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设深度纹理模式",
      "ret": "无",
      "params": "深度纹理模式 值"
    },
    {
      "kind": "method",
      "name": "取使用物理属性",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用物理属性",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取焦距",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设焦距",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取传感器尺寸",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设传感器尺寸",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取镜头移位",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设镜头移位",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取挡板适配",
      "ret": "挡板适配",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设挡板适配",
      "ret": "无",
      "params": "挡板适配 值"
    },
    {
      "kind": "method",
      "name": "取相机类型",
      "ret": "相机类型",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设相机类型",
      "ret": "无",
      "params": "相机类型 值"
    },
    {
      "kind": "method",
      "name": "取允许动态分辨率",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设允许动态分辨率",
      "ret": "无",
      "params": "真假 值"
    }
  ],
  "刚体": [
    {
      "kind": "method",
      "name": "取速度",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设速度",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "添加力",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "添加力模式",
      "ret": "无",
      "params": "向量3 力, 力模式 模式"
    },
    {
      "kind": "method",
      "name": "添加位置力",
      "ret": "无",
      "params": "向量3 力, 向量3 位置"
    },
    {
      "kind": "method",
      "name": "添加位置力模式",
      "ret": "无",
      "params": "向量3 力, 向量3 位置, 力模式 模式"
    },
    {
      "kind": "method",
      "name": "添加相对力",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取质量",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设质量",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取重力",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设重力",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取运动学",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设运动学",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取阻力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阻力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取角阻力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设角阻力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取角速度",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设角速度",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取最大角速度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设最大角速度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取最大线性速度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设最大线性速度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取位置",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设位置",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取刚体旋转",
      "ret": "四元数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设刚体旋转",
      "ret": "无",
      "params": "四元数 值"
    },
    {
      "kind": "method",
      "name": "取检测碰撞",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设检测碰撞",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取求解器迭代",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设求解器迭代",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取求解器速度迭代",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设求解器速度迭代",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取自动质心",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设自动质心",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取自动惯性张量",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设自动惯性张量",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "添加相对力模式",
      "ret": "无",
      "params": "向量3 力, 力模式 模式"
    },
    {
      "kind": "method",
      "name": "添加相对扭矩模式",
      "ret": "无",
      "params": "向量3 扭矩, 力模式 模式"
    },
    {
      "kind": "method",
      "name": "取旋转冻结",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设旋转冻结",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取插值",
      "ret": "刚体插值",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设插值",
      "ret": "无",
      "params": "刚体插值 值"
    },
    {
      "kind": "method",
      "name": "取碰撞检测",
      "ret": "碰撞检测",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设碰撞检测",
      "ret": "无",
      "params": "碰撞检测 值"
    },
    {
      "kind": "method",
      "name": "取约束",
      "ret": "刚体约束",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设约束",
      "ret": "无",
      "params": "刚体约束 值"
    },
    {
      "kind": "method",
      "name": "移动位置",
      "ret": "无",
      "params": "向量3 位置"
    },
    {
      "kind": "method",
      "name": "移动旋转",
      "ret": "无",
      "params": "四元数 旋转"
    },
    {
      "kind": "method",
      "name": "休眠",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "唤醒",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取休眠",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "添加扭矩",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "添加扭矩模式",
      "ret": "无",
      "params": "向量3 扭矩, 力模式 模式"
    },
    {
      "kind": "method",
      "name": "添加相对扭矩",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "添加爆炸力",
      "ret": "无",
      "params": "浮点数 力, 向量3 位置, 浮点数 半径, 浮点数 向上"
    },
    {
      "kind": "method",
      "name": "取点速度",
      "ret": "向量3",
      "params": "向量3 世界点"
    },
    {
      "kind": "method",
      "name": "取相对点速度",
      "ret": "向量3",
      "params": "向量3 世界点"
    },
    {
      "kind": "method",
      "name": "取最近点",
      "ret": "向量3",
      "params": "向量3 位置"
    },
    {
      "kind": "method",
      "name": "取质心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设质心",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取世界质心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取惯性张量",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设惯性张量",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取惯性张量旋转",
      "ret": "四元数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设惯性张量旋转",
      "ret": "无",
      "params": "四元数 值"
    },
    {
      "kind": "method",
      "name": "取最大去穿透速度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设最大去穿透速度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取休眠阈值",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设休眠阈值",
      "ret": "无",
      "params": "浮点数 值"
    }
  ],
  "恒定力": [
    {
      "kind": "method",
      "name": "取恒力",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设恒力",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取恒扭矩",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设恒扭矩",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取相对恒力",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设相对恒力",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取相对恒扭矩",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设相对恒扭矩",
      "ret": "无",
      "params": "向量3 值"
    }
  ],
  "关节体": [
    {
      "kind": "method",
      "name": "取质量",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设质量",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取不可移动",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设不可移动",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取重力",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设重力",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取线性阻尼",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设线性阻尼",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取角阻尼",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设角阻尼",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取线速度",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设线速度",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取角速度",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设角速度",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取关节类型",
      "ret": "关节类型",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取锚点位置",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设锚点位置",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取锚点旋转",
      "ret": "四元数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设锚点旋转",
      "ret": "无",
      "params": "四元数 值"
    },
    {
      "kind": "method",
      "name": "取父锚点位置",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取父锚点旋转",
      "ret": "四元数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取连接关节体",
      "ret": "关节体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "添加力",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "添加相对力",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "添加扭矩",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "添加相对扭矩",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "休眠",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "唤醒",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取关节体休眠",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "重置质心",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "重置惯性张量",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取求解器迭代",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设求解器迭代",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取求解器速度迭代",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设求解器速度迭代",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取X驱动",
      "ret": "关节体驱动",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设X驱动",
      "ret": "无",
      "params": "关节体驱动 值"
    },
    {
      "kind": "method",
      "name": "取Y驱动",
      "ret": "关节体驱动",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设Y驱动",
      "ret": "无",
      "params": "关节体驱动 值"
    },
    {
      "kind": "method",
      "name": "取Z驱动",
      "ret": "关节体驱动",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设Z驱动",
      "ret": "无",
      "params": "关节体驱动 值"
    },
    {
      "kind": "method",
      "name": "取关节位置",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取关节速度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取关节加速度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取关节力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取驱动力",
      "ret": "浮点数",
      "params": ""
    }
  ],
  "动画曲线": [
    {
      "kind": "method",
      "name": "添加关键帧",
      "ret": "整数",
      "params": "浮点数 时间, 浮点数 值"
    },
    {
      "kind": "method",
      "name": "删除关键帧",
      "ret": "无",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "移动关键帧",
      "ret": "无",
      "params": "整数 索引, 浮点数 时间"
    },
    {
      "kind": "method",
      "name": "设关键帧切线",
      "ret": "无",
      "params": "整数 索引, 浮点数 入切线, 浮点数 出切线"
    },
    {
      "kind": "method",
      "name": "清除关键帧",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取关键帧数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取关键帧时间",
      "ret": "浮点数",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "取关键帧值",
      "ret": "浮点数",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "求值",
      "ret": "浮点数",
      "params": "浮点数 时间"
    },
    {
      "kind": "method",
      "name": "平滑切线",
      "ret": "无",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "取前循环模式",
      "ret": "循环模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设前循环模式",
      "ret": "无",
      "params": "循环模式 值"
    },
    {
      "kind": "method",
      "name": "取后循环模式",
      "ret": "循环模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设后循环模式",
      "ret": "无",
      "params": "循环模式 值"
    }
  ],
  "动画器": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取应用根运动",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设应用根运动",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取更新模式",
      "ret": "动画更新",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设更新模式",
      "ret": "无",
      "params": "动画更新 值"
    },
    {
      "kind": "method",
      "name": "取剔除模式",
      "ret": "动画剔除",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设剔除模式",
      "ret": "无",
      "params": "动画剔除 值"
    },
    {
      "kind": "method",
      "name": "播放",
      "ret": "无",
      "params": "文本 名称"
    },
    {
      "kind": "method",
      "name": "播放层",
      "ret": "无",
      "params": "文本 名称, 整数 层, 浮点数 归一化时间"
    },
    {
      "kind": "method",
      "name": "停止动画",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设置触发器",
      "ret": "无",
      "params": "文本 名称"
    },
    {
      "kind": "method",
      "name": "重置触发器",
      "ret": "无",
      "params": "文本 名称"
    },
    {
      "kind": "method",
      "name": "设置浮点参数",
      "ret": "无",
      "params": "文本 名称, 浮点数 值"
    },
    {
      "kind": "method",
      "name": "设置浮点参数平滑",
      "ret": "无",
      "params": "文本 名称, 浮点数 值, 浮点数 阻尼, 浮点数 帧间隔"
    },
    {
      "kind": "method",
      "name": "设置整数参数",
      "ret": "无",
      "params": "文本 名称, 整数 值"
    },
    {
      "kind": "method",
      "name": "设置真假参数",
      "ret": "无",
      "params": "文本 名称, 真假 值"
    },
    {
      "kind": "method",
      "name": "取浮点参数",
      "ret": "浮点数",
      "params": "文本 名称"
    },
    {
      "kind": "method",
      "name": "取整数参数",
      "ret": "整数",
      "params": "文本 名称"
    },
    {
      "kind": "method",
      "name": "取真假参数",
      "ret": "真假",
      "params": "文本 名称"
    },
    {
      "kind": "method",
      "name": "取动画速度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设动画速度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取层权重",
      "ret": "浮点数",
      "params": "整数 层"
    },
    {
      "kind": "method",
      "name": "设层权重",
      "ret": "无",
      "params": "整数 层, 浮点数 值"
    },
    {
      "kind": "method",
      "name": "取层数",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取层名",
      "ret": "文本",
      "params": "整数 层"
    },
    {
      "kind": "method",
      "name": "取层索引",
      "ret": "整数",
      "params": "文本 名称"
    },
    {
      "kind": "method",
      "name": "交叉淡入",
      "ret": "无",
      "params": "文本 名称, 浮点数 时长"
    },
    {
      "kind": "method",
      "name": "交叉淡入层",
      "ret": "无",
      "params": "文本 名称, 浮点数 时长, 整数 层, 浮点数 归一化时间"
    },
    {
      "kind": "method",
      "name": "交叉淡入固定",
      "ret": "无",
      "params": "文本 名称, 浮点数 时长, 整数 层"
    },
    {
      "kind": "method",
      "name": "设IK位置",
      "ret": "无",
      "params": "IK目标 目标, 向量3 位置"
    },
    {
      "kind": "method",
      "name": "设IK旋转",
      "ret": "无",
      "params": "IK目标 目标, 四元数 旋转"
    },
    {
      "kind": "method",
      "name": "设IK位置权重",
      "ret": "无",
      "params": "IK目标 目标, 浮点数 权重"
    },
    {
      "kind": "method",
      "name": "设IK旋转权重",
      "ret": "无",
      "params": "IK目标 目标, 浮点数 权重"
    },
    {
      "kind": "method",
      "name": "取IK位置",
      "ret": "向量3",
      "params": "IK目标 目标"
    },
    {
      "kind": "method",
      "name": "取IK旋转",
      "ret": "四元数",
      "params": "IK目标 目标"
    },
    {
      "kind": "method",
      "name": "设看向位置",
      "ret": "无",
      "params": "向量3 位置"
    },
    {
      "kind": "method",
      "name": "设看向权重",
      "ret": "无",
      "params": "浮点数 权重"
    },
    {
      "kind": "method",
      "name": "取当前动画哈希",
      "ret": "整数",
      "params": "整数 层"
    },
    {
      "kind": "method",
      "name": "取当前动画进度",
      "ret": "浮点数",
      "params": "整数 层"
    },
    {
      "kind": "method",
      "name": "取当前动画长度",
      "ret": "浮点数",
      "params": "整数 层"
    },
    {
      "kind": "method",
      "name": "取当前动画是否",
      "ret": "真假",
      "params": "整数 层, 文本 名称"
    },
    {
      "kind": "method",
      "name": "取当前动画过渡",
      "ret": "真假",
      "params": "整数 层"
    },
    {
      "kind": "method",
      "name": "取当前动画片段数量",
      "ret": "整数",
      "params": "整数 层"
    },
    {
      "kind": "method",
      "name": "取当前动画片段名",
      "ret": "文本",
      "params": "整数 层, 整数 索引"
    },
    {
      "kind": "method",
      "name": "取当前动画片段权重",
      "ret": "浮点数",
      "params": "整数 层, 整数 索引"
    },
    {
      "kind": "method",
      "name": "取下一动画片段数量",
      "ret": "整数",
      "params": "整数 层"
    },
    {
      "kind": "method",
      "name": "取下一动画片段名",
      "ret": "文本",
      "params": "整数 层, 整数 索引"
    },
    {
      "kind": "method",
      "name": "取下一动画片段权重",
      "ret": "浮点数",
      "params": "整数 层, 整数 索引"
    },
    {
      "kind": "method",
      "name": "取动画参数数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取动画参数名",
      "ret": "文本",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "取动画参数类型",
      "ret": "动画参数类型",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "取根位置",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设根位置",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取根旋转",
      "ret": "四元数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设根旋转",
      "ret": "无",
      "params": "四元数 值"
    }
  ],
  "音源": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "播放",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "停止声音",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "暂停声音",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "继续声音",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "播放音频",
      "ret": "无",
      "params": "音频片段 音频"
    },
    {
      "kind": "method",
      "name": "播放音频音量",
      "ret": "无",
      "params": "音频片段 音频, 浮点数 音量"
    },
    {
      "kind": "method",
      "name": "取音频片段",
      "ret": "音频片段",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设音频片段",
      "ret": "无",
      "params": "音频片段 音频"
    },
    {
      "kind": "method",
      "name": "取播放时间",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设播放时间",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取时间采样",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设时间采样",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取忽略监听暂停",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设忽略监听暂停",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取音频唤醒播放",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设音频唤醒播放",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取忽略监听音量",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设忽略监听音量",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取绕过效果",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设绕过效果",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取绕过监听效果",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设绕过监听效果",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取绕过混响区",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设绕过混响区",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取音量",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设音量",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取循环",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设循环",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取音高",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设音高",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取静音",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设静音",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取正在播放",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取空间混合",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设空间混合",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取多普勒",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设多普勒",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取最小距离",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设最小距离",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取最大距离",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设最大距离",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取优先级",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设优先级",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取声道",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设声道",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取混响混合",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设混响混合",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取空间化",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设空间化",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取扩散",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设扩散",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取滚降模式",
      "ret": "音频滚降",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设滚降模式",
      "ret": "无",
      "params": "音频滚降 值"
    },
    {
      "kind": "method",
      "name": "取输出混合器组",
      "ret": "音频混合器组",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设输出混合器组",
      "ret": "无",
      "params": "音频混合器组 值"
    }
  ],
  "音频混合器": [
    {
      "kind": "method",
      "name": "取混合器音量",
      "ret": "浮点数",
      "params": "文本 名称"
    },
    {
      "kind": "method",
      "name": "设混合器音量",
      "ret": "无",
      "params": "文本 名称, 浮点数 值"
    },
    {
      "kind": "method",
      "name": "查找快照",
      "ret": "音频快照",
      "params": "文本 名称"
    },
    {
      "kind": "method",
      "name": "查找组",
      "ret": "列表<音频混合器组>",
      "params": "文本 名称"
    },
    {
      "kind": "method",
      "name": "取混合器更新模式",
      "ret": "音频混合器更新模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设混合器更新模式",
      "ret": "无",
      "params": "音频混合器更新模式 值"
    },
    {
      "kind": "method",
      "name": "取混合器输出组",
      "ret": "音频混合器组",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设混合器输出组",
      "ret": "无",
      "params": "音频混合器组 值"
    }
  ],
  "音频混合器组": [
    {
      "kind": "method",
      "name": "取音频混合器",
      "ret": "音频混合器",
      "params": ""
    }
  ],
  "音频快照": [
    {
      "kind": "method",
      "name": "过渡到",
      "ret": "无",
      "params": "浮点数 时长"
    },
    {
      "kind": "method",
      "name": "取快照混合器",
      "ret": "音频混合器",
      "params": ""
    }
  ],
  "细节层次组": [
    {
      "kind": "method",
      "name": "取细节层次启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设细节层次启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取细节层次大小",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设细节层次大小",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取细节层次淡化模式",
      "ret": "细节层次淡化模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设细节层次淡化模式",
      "ret": "无",
      "params": "细节层次淡化模式 值"
    },
    {
      "kind": "method",
      "name": "取细节层次数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取细节层次参考点",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设细节层次参考点",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "强制细节层次",
      "ret": "无",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "重新计算细节层次包围盒",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取细节层次过渡高度",
      "ret": "浮点数",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "设细节层次过渡高度",
      "ret": "无",
      "params": "整数 索引, 浮点数 值"
    },
    {
      "kind": "method",
      "name": "取细节层次淡入宽度",
      "ret": "浮点数",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "设细节层次淡入宽度",
      "ret": "无",
      "params": "整数 索引, 浮点数 值"
    },
    {
      "kind": "method",
      "name": "取细节层次渲染器数量",
      "ret": "整数",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "取细节层次渲染器",
      "ret": "渲染器",
      "params": "整数 索引, 整数 子索引"
    }
  ],
  "角色控制器": [
    {
      "kind": "method",
      "name": "移动",
      "ret": "无",
      "params": "向量3 位移"
    },
    {
      "kind": "method",
      "name": "移动并取碰撞",
      "ret": "碰撞标志",
      "params": "向量3 位移"
    },
    {
      "kind": "method",
      "name": "简单移动",
      "ret": "无",
      "params": "向量3 位移"
    },
    {
      "kind": "method",
      "name": "简单移动并取着地",
      "ret": "真假",
      "params": "向量3 位移"
    },
    {
      "kind": "method",
      "name": "取碰撞标志",
      "ret": "碰撞标志",
      "params": ""
    },
    {
      "kind": "method",
      "name": "着地",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取速度",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取坡度限制",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设坡度限制",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取台阶偏移",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设台阶偏移",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取高度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设高度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取半径",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设半径",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设中心",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取皮肤宽度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设皮肤宽度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取最小移动距离",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设最小移动距离",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取检测碰撞",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设检测碰撞",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取重叠恢复",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设重叠恢复",
      "ret": "无",
      "params": "真假 值"
    }
  ],
  "风区": [
    {
      "kind": "method",
      "name": "取风模式",
      "ret": "风模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设风模式",
      "ret": "无",
      "params": "风模式 值"
    },
    {
      "kind": "method",
      "name": "取半径",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设半径",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取主风力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设主风力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取湍流",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设湍流",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取脉冲幅度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设脉冲幅度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取脉冲频率",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设脉冲频率",
      "ret": "无",
      "params": "浮点数 值"
    }
  ],
  "天空盒": [
    {
      "kind": "method",
      "name": "取材质",
      "ret": "材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设材质",
      "ret": "无",
      "params": "材质 值"
    }
  ],
  "地形": [
    {
      "kind": "method",
      "name": "取地形数据",
      "ret": "地形数据",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设地形数据",
      "ret": "无",
      "params": "地形数据 值"
    },
    {
      "kind": "method",
      "name": "取基础贴图距离",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设基础贴图距离",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取树距离",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设树距离",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取细节距离",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设细节距离",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取高度图误差",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设高度图误差",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取绘制树木",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设绘制树木",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取绘制高度图",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设绘制高度图",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取绘制实例",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设绘制实例",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取树广告牌距离",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设树广告牌距离",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取树交叉淡出长度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设树交叉淡出长度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取树最大完整LOD数",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设树最大完整LOD数",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取细节对象密度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设细节对象密度",
      "ret": "无",
      "params": "浮点数 值"
    }
  ],
  "地形碰撞体": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取是触发器",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设是触发器",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取物理材质",
      "ret": "物理材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质",
      "ret": "无",
      "params": "物理材质 值"
    },
    {
      "kind": "method",
      "name": "取物理材质实例",
      "ret": "物理材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质实例",
      "ret": "无",
      "params": "物理材质 值"
    },
    {
      "kind": "method",
      "name": "取接触偏移",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设接触偏移",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取提供接触",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设提供接触",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取包围盒",
      "ret": "包围盒",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取最近点包围盒",
      "ret": "向量3",
      "params": "向量3 位置"
    },
    {
      "kind": "method",
      "name": "取附加刚体",
      "ret": "刚体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最小",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最大",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取地形数据",
      "ret": "地形数据",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设地形数据",
      "ret": "无",
      "params": "地形数据 值"
    }
  ],
  "地形数据": [
    {
      "kind": "method",
      "name": "取地形尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设地形尺寸",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取高度图宽度",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取高度图高度",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取高度图分辨率",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设高度图分辨率",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取高度图点",
      "ret": "浮点数",
      "params": "整数 x, 整数 z"
    },
    {
      "kind": "method",
      "name": "设高度图点",
      "ret": "无",
      "params": "整数 x, 整数 z, 浮点数 值"
    },
    {
      "kind": "method",
      "name": "取高度图数据",
      "ret": "列表<浮点数>",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设高度图数据",
      "ret": "无",
      "params": "列表<浮点数> 值"
    }
  ],
  "导航代理": [
    {
      "kind": "method",
      "name": "设目的地",
      "ret": "无",
      "params": "向量3 目标"
    },
    {
      "kind": "method",
      "name": "取剩余距离",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取移动速度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设移动速度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取停止距离",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设停止距离",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取加速度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设加速度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取角速度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设角速度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "停止导航",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "恢复导航",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取路径待定",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取有路径",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取速度",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取期望速度",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取路径",
      "ret": "列表<向量3>",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取路径状态",
      "ret": "路径状态",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取在导航网格",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "重置路径",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取更新位置",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设更新位置",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取更新旋转",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设更新旋转",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取避障优先级",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设避障优先级",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取基础偏移",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设基础偏移",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取导航半径",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设导航半径",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取导航高度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设导航高度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取自动重新寻路",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设自动重新寻路",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取代理类型ID",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设代理类型ID",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取自动刹车",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设自动刹车",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取避障类型",
      "ret": "避障类型",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设避障类型",
      "ret": "无",
      "params": "避障类型 值"
    },
    {
      "kind": "method",
      "name": "取避让层遮罩",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设避让层遮罩",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取区域遮罩",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设区域遮罩",
      "ret": "无",
      "params": "整数 值"
    }
  ],
  "导航障碍": [
    {
      "kind": "method",
      "name": "取形状",
      "ret": "导航障碍形状",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设形状",
      "ret": "无",
      "params": "导航障碍形状 值"
    },
    {
      "kind": "method",
      "name": "取障碍尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设障碍尺寸",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设中心",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取雕刻",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设雕刻",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取仅静止雕刻",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设仅静止雕刻",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取雕刻移动阈值",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设雕刻移动阈值",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取雕刻时间",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设雕刻时间",
      "ret": "无",
      "params": "浮点数 值"
    }
  ],
  "光斑": [],
  "灯光": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取颜色",
      "ret": "颜色",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设颜色",
      "ret": "无",
      "params": "颜色 值"
    },
    {
      "kind": "method",
      "name": "取强度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设强度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取范围",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设范围",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取灯光类型",
      "ret": "灯光类型",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设灯光类型",
      "ret": "无",
      "params": "灯光类型 值"
    },
    {
      "kind": "method",
      "name": "取阴影",
      "ret": "灯光阴影",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阴影",
      "ret": "无",
      "params": "灯光阴影 值"
    },
    {
      "kind": "method",
      "name": "取阴影分辨率",
      "ret": "阴影分辨率",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阴影分辨率",
      "ret": "无",
      "params": "阴影分辨率 值"
    },
    {
      "kind": "method",
      "name": "取阴影自定义分辨率",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阴影自定义分辨率",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取渲染模式",
      "ret": "灯光渲染模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设渲染模式",
      "ret": "无",
      "params": "灯光渲染模式 值"
    },
    {
      "kind": "method",
      "name": "取光斑",
      "ret": "光斑",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设光斑",
      "ret": "无",
      "params": "光斑 值"
    },
    {
      "kind": "method",
      "name": "取光照遮罩",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设光照遮罩",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取阴影近平面",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阴影近平面",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取投影纹理",
      "ret": "纹理",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设投影纹理",
      "ret": "无",
      "params": "纹理 值"
    },
    {
      "kind": "method",
      "name": "取聚光角",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设聚光角",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取内聚光角",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设内聚光角",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取阴影强度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阴影强度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取阴影偏移",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阴影偏移",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取阴影法线偏移",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阴影法线偏移",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取阴影半径",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阴影半径",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取阴影角度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阴影角度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取间接光强度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设间接光强度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取使用色温",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用色温",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取色温",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设色温",
      "ret": "无",
      "params": "浮点数 值"
    }
  ],
  "画布组": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取透明度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设透明度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取可交互",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设可交互",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取阻挡射线",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阻挡射线",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取忽略父级组",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设忽略父级组",
      "ret": "无",
      "params": "真假 值"
    }
  ],
  "画布": [
    {
      "kind": "method",
      "name": "取排序层",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序层",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取排序层名称",
      "ret": "文本",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序层名称",
      "ret": "无",
      "params": "文本 值"
    },
    {
      "kind": "method",
      "name": "取排序层ID",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序层ID",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取覆盖排序",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设覆盖排序",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取排序顺序",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序顺序",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取根画布",
      "ret": "画布",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取像素完美",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设像素完美",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取渲染模式",
      "ret": "渲染模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设渲染模式",
      "ret": "无",
      "params": "渲染模式 值"
    },
    {
      "kind": "method",
      "name": "取世界相机",
      "ret": "相机",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设世界相机",
      "ret": "无",
      "params": "相机 值"
    },
    {
      "kind": "method",
      "name": "取平面距离",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设平面距离",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取画布目标显示",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设画布目标显示",
      "ret": "无",
      "params": "整数 值"
    }
  ],
  "图形射线投射器": [
    {
      "kind": "method",
      "name": "取忽略反转图形",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设忽略反转图形",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取阻挡遮罩",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阻挡遮罩",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取阻挡对象",
      "ret": "阻挡对象",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阻挡对象",
      "ret": "无",
      "params": "阻挡对象 值"
    }
  ],
  "事件系统": [
    {
      "kind": "method",
      "name": "取当前选中对象",
      "ret": "游戏对象",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设当前选中对象",
      "ret": "无",
      "params": "游戏对象 值"
    },
    {
      "kind": "method",
      "name": "取首先选中对象",
      "ret": "游戏对象",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设首先选中对象",
      "ret": "无",
      "params": "游戏对象 值"
    },
    {
      "kind": "method",
      "name": "取发送导航事件",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设发送导航事件",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取像素拖动阈值",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设像素拖动阈值",
      "ret": "无",
      "params": "整数 值"
    }
  ],
  "画布缩放器": [
    {
      "kind": "method",
      "name": "取缩放模式",
      "ret": "画布缩放模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设缩放模式",
      "ret": "无",
      "params": "画布缩放模式 值"
    },
    {
      "kind": "method",
      "name": "取缩放因子",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设缩放因子",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取参考分辨率",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设参考分辨率",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取屏幕匹配模式",
      "ret": "屏幕匹配模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设屏幕匹配模式",
      "ret": "无",
      "params": "屏幕匹配模式 值"
    },
    {
      "kind": "method",
      "name": "取匹配宽高比",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设匹配宽高比",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取参考像素每单位",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设参考像素每单位",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取动态像素每单位",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设动态像素每单位",
      "ret": "无",
      "params": "浮点数 值"
    }
  ],
  "布局元素": [
    {
      "kind": "method",
      "name": "取最小宽度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设最小宽度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取最小高度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设最小高度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取首选宽度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设首选宽度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取首选高度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设首选高度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取灵活宽度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设灵活宽度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取灵活高度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设灵活高度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取忽略布局",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设忽略布局",
      "ret": "无",
      "params": "真假 值"
    }
  ],
  "内边距": [
    {
      "kind": "method",
      "name": "取左边界",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取右边界",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取上边界",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取下边界",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设左边界",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "设右边界",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "设上边界",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "设下边界",
      "ret": "无",
      "params": "整数 值"
    }
  ],
  "网格布局组": [
    {
      "kind": "method",
      "name": "取内边距",
      "ret": "内边距",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设内边距",
      "ret": "无",
      "params": "内边距 值"
    },
    {
      "kind": "method",
      "name": "取起始角",
      "ret": "网格起始角",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设起始角",
      "ret": "无",
      "params": "网格起始角 值"
    },
    {
      "kind": "method",
      "name": "取起始轴",
      "ret": "网格起始轴",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设起始轴",
      "ret": "无",
      "params": "网格起始轴 值"
    },
    {
      "kind": "method",
      "name": "取子对齐",
      "ret": "文本对齐",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设子对齐",
      "ret": "无",
      "params": "文本对齐 值"
    },
    {
      "kind": "method",
      "name": "取单元格大小",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设单元格大小",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取间距",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设间距",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取网格约束",
      "ret": "网格约束",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设网格约束",
      "ret": "无",
      "params": "网格约束 值"
    },
    {
      "kind": "method",
      "name": "取约束列数",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设约束列数",
      "ret": "无",
      "params": "整数 值"
    }
  ],
  "垂直布局组": [
    {
      "kind": "method",
      "name": "取内边距",
      "ret": "内边距",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设内边距",
      "ret": "无",
      "params": "内边距 值"
    },
    {
      "kind": "method",
      "name": "取子间距",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设子间距",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取子对齐",
      "ret": "文本对齐",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设子对齐",
      "ret": "无",
      "params": "文本对齐 值"
    },
    {
      "kind": "method",
      "name": "取控制子宽",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设控制子宽",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取控制子高",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设控制子高",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取扩展子宽",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设扩展子宽",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取扩展子高",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设扩展子高",
      "ret": "无",
      "params": "真假 值"
    }
  ],
  "水平布局组": [
    {
      "kind": "method",
      "name": "取内边距",
      "ret": "内边距",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设内边距",
      "ret": "无",
      "params": "内边距 值"
    },
    {
      "kind": "method",
      "name": "取子间距",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设子间距",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取子对齐",
      "ret": "文本对齐",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设子对齐",
      "ret": "无",
      "params": "文本对齐 值"
    },
    {
      "kind": "method",
      "name": "取控制子宽",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设控制子宽",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取控制子高",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设控制子高",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取扩展子宽",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设扩展子宽",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取扩展子高",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设扩展子高",
      "ret": "无",
      "params": "真假 值"
    }
  ],
  "内容尺寸适配器": [
    {
      "kind": "method",
      "name": "取水平适配",
      "ret": "内容适配",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设水平适配",
      "ret": "无",
      "params": "内容适配 值"
    },
    {
      "kind": "method",
      "name": "取垂直适配",
      "ret": "内容适配",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设垂直适配",
      "ret": "无",
      "params": "内容适配 值"
    }
  ],
  "宽高比适配器": [
    {
      "kind": "method",
      "name": "取模式",
      "ret": "宽高比模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设模式",
      "ret": "无",
      "params": "宽高比模式 值"
    },
    {
      "kind": "method",
      "name": "取宽高比",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设宽高比",
      "ret": "无",
      "params": "浮点数 值"
    }
  ],
  "矩形变换": [
    {
      "kind": "method",
      "name": "取矩形",
      "ret": "矩形",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取尺寸",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设尺寸",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取锚定位置",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设锚定位置",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取锚点最小",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设锚点最小",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取锚点最大",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设锚点最大",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取轴心",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设轴心",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取偏移最小",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设偏移最小",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取偏移最大",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设偏移最大",
      "ret": "无",
      "params": "向量2 值"
    }
  ],
  "刚体2D": [
    {
      "kind": "method",
      "name": "取速度",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设速度",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取位置2D",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设位置2D",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取旋转2D",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设旋转2D",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "添加力",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "添加力模式",
      "ret": "无",
      "params": "向量2 力, 力模式2D 模式"
    },
    {
      "kind": "method",
      "name": "取质量",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设质量",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取阻力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阻力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取角阻力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设角阻力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取角速度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设角速度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取重力缩放",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设重力缩放",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取旋转冻结",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设旋转冻结",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取模拟",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设模拟",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "移动位置",
      "ret": "无",
      "params": "向量2 位置"
    },
    {
      "kind": "method",
      "name": "移动旋转",
      "ret": "无",
      "params": "浮点数 角度"
    },
    {
      "kind": "method",
      "name": "添加扭矩2D",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "添加位置力2D",
      "ret": "无",
      "params": "向量2 力, 向量2 位置"
    },
    {
      "kind": "method",
      "name": "休眠2D",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "唤醒2D",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取休眠2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取插值2D",
      "ret": "刚体插值2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设插值2D",
      "ret": "无",
      "params": "刚体插值2D 值"
    },
    {
      "kind": "method",
      "name": "取碰撞检测2D",
      "ret": "碰撞检测2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设碰撞检测2D",
      "ret": "无",
      "params": "碰撞检测2D 值"
    },
    {
      "kind": "method",
      "name": "取约束2D",
      "ret": "刚体约束2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设约束2D",
      "ret": "无",
      "params": "刚体约束2D 值"
    },
    {
      "kind": "method",
      "name": "取自动质量2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设自动质量2D",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取质心2D",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设质心2D",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取惯性2D",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设惯性2D",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取休眠模式2D",
      "ret": "休眠模式2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设休眠模式2D",
      "ret": "无",
      "params": "休眠模式2D 值"
    }
  ],
  "碰撞体2D": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取是触发器",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设是触发器",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取包围盒中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最小",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最大",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取物理材质2D",
      "ret": "物理材质2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质2D",
      "ret": "无",
      "params": "物理材质2D 值"
    },
    {
      "kind": "method",
      "name": "取物理材质实例2D",
      "ret": "物理材质2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质实例2D",
      "ret": "无",
      "params": "物理材质2D 值"
    },
    {
      "kind": "method",
      "name": "取密度2D",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设密度2D",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取被复合使用2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设被复合使用2D",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取被效应器使用2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设被效应器使用2D",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取附加刚体2D",
      "ret": "刚体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取形状数量2D",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒2D",
      "ret": "包围盒",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取最近点2D",
      "ret": "向量2",
      "params": "向量2 位置"
    },
    {
      "kind": "method",
      "name": "取偏移2D",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设偏移2D",
      "ret": "无",
      "params": "向量2 值"
    }
  ],
  "物理材质2D": [
    {
      "kind": "method",
      "name": "取摩擦",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设摩擦",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取弹力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设弹力",
      "ret": "无",
      "params": "浮点数 值"
    }
  ],
  "盒碰撞体2D": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取是触发器",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设是触发器",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取包围盒中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最小",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最大",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取物理材质2D",
      "ret": "物理材质2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质2D",
      "ret": "无",
      "params": "物理材质2D 值"
    },
    {
      "kind": "method",
      "name": "取物理材质实例2D",
      "ret": "物理材质2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质实例2D",
      "ret": "无",
      "params": "物理材质2D 值"
    },
    {
      "kind": "method",
      "name": "取密度2D",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设密度2D",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取被复合使用2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设被复合使用2D",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取被效应器使用2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设被效应器使用2D",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取附加刚体2D",
      "ret": "刚体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取形状数量2D",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒2D",
      "ret": "包围盒",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取最近点2D",
      "ret": "向量2",
      "params": "向量2 位置"
    },
    {
      "kind": "method",
      "name": "取偏移2D",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设偏移2D",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取盒子2D尺寸",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设盒子2D尺寸",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取盒子2D偏移",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设盒子2D偏移",
      "ret": "无",
      "params": "向量2 值"
    }
  ],
  "圆碰撞体2D": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取是触发器",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设是触发器",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取包围盒中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最小",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最大",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取物理材质2D",
      "ret": "物理材质2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质2D",
      "ret": "无",
      "params": "物理材质2D 值"
    },
    {
      "kind": "method",
      "name": "取物理材质实例2D",
      "ret": "物理材质2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质实例2D",
      "ret": "无",
      "params": "物理材质2D 值"
    },
    {
      "kind": "method",
      "name": "取密度2D",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设密度2D",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取被复合使用2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设被复合使用2D",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取被效应器使用2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设被效应器使用2D",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取附加刚体2D",
      "ret": "刚体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取形状数量2D",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒2D",
      "ret": "包围盒",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取最近点2D",
      "ret": "向量2",
      "params": "向量2 位置"
    },
    {
      "kind": "method",
      "name": "取偏移2D",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设偏移2D",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取圆2D半径",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设圆2D半径",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取圆2D偏移",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设圆2D偏移",
      "ret": "无",
      "params": "向量2 值"
    }
  ],
  "边碰撞体2D": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取是触发器",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设是触发器",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取包围盒中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最小",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最大",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取物理材质2D",
      "ret": "物理材质2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质2D",
      "ret": "无",
      "params": "物理材质2D 值"
    },
    {
      "kind": "method",
      "name": "取物理材质实例2D",
      "ret": "物理材质2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质实例2D",
      "ret": "无",
      "params": "物理材质2D 值"
    },
    {
      "kind": "method",
      "name": "取密度2D",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设密度2D",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取被复合使用2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设被复合使用2D",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取被效应器使用2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设被效应器使用2D",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取附加刚体2D",
      "ret": "刚体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取形状数量2D",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒2D",
      "ret": "包围盒",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取最近点2D",
      "ret": "向量2",
      "params": "向量2 位置"
    },
    {
      "kind": "method",
      "name": "取偏移2D",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设偏移2D",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取边缘半径",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设边缘半径",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取点数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取边点",
      "ret": "列表<向量2>",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设边点",
      "ret": "无",
      "params": "列表<向量2> 值"
    },
    {
      "kind": "method",
      "name": "取边点索引",
      "ret": "向量2",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "设边点索引",
      "ret": "无",
      "params": "整数 索引, 向量2 值"
    }
  ],
  "胶囊碰撞体2D": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取是触发器",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设是触发器",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取包围盒中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最小",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最大",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取物理材质2D",
      "ret": "物理材质2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质2D",
      "ret": "无",
      "params": "物理材质2D 值"
    },
    {
      "kind": "method",
      "name": "取物理材质实例2D",
      "ret": "物理材质2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质实例2D",
      "ret": "无",
      "params": "物理材质2D 值"
    },
    {
      "kind": "method",
      "name": "取密度2D",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设密度2D",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取被复合使用2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设被复合使用2D",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取被效应器使用2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设被效应器使用2D",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取附加刚体2D",
      "ret": "刚体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取形状数量2D",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒2D",
      "ret": "包围盒",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取最近点2D",
      "ret": "向量2",
      "params": "向量2 位置"
    },
    {
      "kind": "method",
      "name": "取偏移2D",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设偏移2D",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取胶囊尺寸",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设胶囊尺寸",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取胶囊方向",
      "ret": "胶囊方向2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设胶囊方向",
      "ret": "无",
      "params": "胶囊方向2D 值"
    }
  ],
  "多边形碰撞体2D": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取是触发器",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设是触发器",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取包围盒中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最小",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最大",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取物理材质2D",
      "ret": "物理材质2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质2D",
      "ret": "无",
      "params": "物理材质2D 值"
    },
    {
      "kind": "method",
      "name": "取物理材质实例2D",
      "ret": "物理材质2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质实例2D",
      "ret": "无",
      "params": "物理材质2D 值"
    },
    {
      "kind": "method",
      "name": "取密度2D",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设密度2D",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取被复合使用2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设被复合使用2D",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取被效应器使用2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设被效应器使用2D",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取附加刚体2D",
      "ret": "刚体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取形状数量2D",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒2D",
      "ret": "包围盒",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取最近点2D",
      "ret": "向量2",
      "params": "向量2 位置"
    },
    {
      "kind": "method",
      "name": "取偏移2D",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设偏移2D",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取路径数",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取总点数",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取多边形点",
      "ret": "列表<向量2>",
      "params": "整数 路径"
    },
    {
      "kind": "method",
      "name": "设多边形点",
      "ret": "无",
      "params": "整数 路径, 列表<向量2> 值"
    }
  ],
  "复合碰撞体2D": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取是触发器",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设是触发器",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取包围盒中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最小",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最大",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取物理材质2D",
      "ret": "物理材质2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质2D",
      "ret": "无",
      "params": "物理材质2D 值"
    },
    {
      "kind": "method",
      "name": "取物理材质实例2D",
      "ret": "物理材质2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质实例2D",
      "ret": "无",
      "params": "物理材质2D 值"
    },
    {
      "kind": "method",
      "name": "取密度2D",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设密度2D",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取被复合使用2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设被复合使用2D",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取被效应器使用2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设被效应器使用2D",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取附加刚体2D",
      "ret": "刚体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取形状数量2D",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒2D",
      "ret": "包围盒",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取最近点2D",
      "ret": "向量2",
      "params": "向量2 位置"
    },
    {
      "kind": "method",
      "name": "取偏移2D",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设偏移2D",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取几何类型",
      "ret": "复合几何类型",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设几何类型",
      "ret": "无",
      "params": "复合几何类型 值"
    },
    {
      "kind": "method",
      "name": "取生成类型",
      "ret": "复合生成类型",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设生成类型",
      "ret": "无",
      "params": "复合生成类型 值"
    },
    {
      "kind": "method",
      "name": "取偏移距离",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设偏移距离",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取复合路径数",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "生成几何",
      "ret": "无",
      "params": ""
    }
  ],
  "效应器2D": [
    {
      "kind": "method",
      "name": "取使用碰撞遮罩",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用碰撞遮罩",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取碰撞遮罩2D",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设碰撞遮罩2D",
      "ret": "无",
      "params": "整数 值"
    }
  ],
  "平台效应器2D": [
    {
      "kind": "method",
      "name": "取使用碰撞遮罩",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用碰撞遮罩",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取碰撞遮罩2D",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设碰撞遮罩2D",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取单向",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设单向",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取单向分组",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设单向分组",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取表面弧",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设表面弧",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取侧摩擦",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设侧摩擦",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取侧反弹",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设侧反弹",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取侧弧",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设侧弧",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取旋转偏移",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设旋转偏移",
      "ret": "无",
      "params": "浮点数 值"
    }
  ],
  "区域效应器2D": [
    {
      "kind": "method",
      "name": "取使用碰撞遮罩",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用碰撞遮罩",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取碰撞遮罩2D",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设碰撞遮罩2D",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取力角度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设力角度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取力大小",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设力大小",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取力变化",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设力变化",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取阻力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阻力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取角阻力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设角阻力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取使用全局角度",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用全局角度",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取力目标",
      "ret": "效应器力模式2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设力目标",
      "ret": "无",
      "params": "效应器力模式2D 值"
    }
  ],
  "点效应器2D": [
    {
      "kind": "method",
      "name": "取使用碰撞遮罩",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用碰撞遮罩",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取碰撞遮罩2D",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设碰撞遮罩2D",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取力大小",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设力大小",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取力变化",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设力变化",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取阻力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阻力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取角阻力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设角阻力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取距离缩放",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设距离缩放",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取力来源",
      "ret": "效应器选择2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设力来源",
      "ret": "无",
      "params": "效应器选择2D 值"
    },
    {
      "kind": "method",
      "name": "取力目标",
      "ret": "效应器力模式2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设力目标",
      "ret": "无",
      "params": "效应器力模式2D 值"
    }
  ],
  "浮力效应器2D": [
    {
      "kind": "method",
      "name": "取使用碰撞遮罩",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用碰撞遮罩",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取碰撞遮罩2D",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设碰撞遮罩2D",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取表面高度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设表面高度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取浮力密度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设浮力密度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取线性阻力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设线性阻力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取浮力角度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设浮力角度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取浮力大小",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设浮力大小",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取浮力变化",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设浮力变化",
      "ret": "无",
      "params": "浮点数 值"
    }
  ],
  "表面效应器2D": [
    {
      "kind": "method",
      "name": "取使用碰撞遮罩",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用碰撞遮罩",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取碰撞遮罩2D",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设碰撞遮罩2D",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取表面速度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设表面速度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取速度变化",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设速度变化",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取力缩放",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设力缩放",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取使用接触力",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用接触力",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取使用摩擦",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用摩擦",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取使用反弹",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用反弹",
      "ret": "无",
      "params": "真假 值"
    }
  ],
  "碰撞2D": [
    {
      "kind": "method",
      "name": "取对象",
      "ret": "游戏对象",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取碰撞体组件",
      "ret": "碰撞体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取其他碰撞体组件",
      "ret": "碰撞体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取刚体组件",
      "ret": "刚体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取相对速度",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取接触数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取接触点",
      "ret": "向量2",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "取接触法线",
      "ret": "向量2",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "取接触2D分离距离",
      "ret": "浮点数",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "取接触2D碰撞体",
      "ret": "碰撞体2D",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "取接触2D其他碰撞体",
      "ret": "碰撞体2D",
      "params": "整数 索引"
    }
  ],
  "物理材质": [
    {
      "kind": "method",
      "name": "取动态摩擦",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设动态摩擦",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取静态摩擦",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设静态摩擦",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取弹力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设弹力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取摩擦组合",
      "ret": "摩擦组合",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设摩擦组合",
      "ret": "无",
      "params": "摩擦组合 值"
    },
    {
      "kind": "method",
      "name": "取弹力组合",
      "ret": "摩擦组合",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设弹力组合",
      "ret": "无",
      "params": "摩擦组合 值"
    }
  ],
  "碰撞体": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取是触发器",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设是触发器",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取物理材质",
      "ret": "物理材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质",
      "ret": "无",
      "params": "物理材质 值"
    },
    {
      "kind": "method",
      "name": "取物理材质实例",
      "ret": "物理材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质实例",
      "ret": "无",
      "params": "物理材质 值"
    },
    {
      "kind": "method",
      "name": "取接触偏移",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设接触偏移",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取提供接触",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设提供接触",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取包围盒",
      "ret": "包围盒",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取最近点包围盒",
      "ret": "向量3",
      "params": "向量3 位置"
    },
    {
      "kind": "method",
      "name": "取附加刚体",
      "ret": "刚体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最小",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最大",
      "ret": "向量3",
      "params": ""
    }
  ],
  "网格碰撞体": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取是触发器",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设是触发器",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取物理材质",
      "ret": "物理材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质",
      "ret": "无",
      "params": "物理材质 值"
    },
    {
      "kind": "method",
      "name": "取物理材质实例",
      "ret": "物理材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质实例",
      "ret": "无",
      "params": "物理材质 值"
    },
    {
      "kind": "method",
      "name": "取接触偏移",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设接触偏移",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取提供接触",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设提供接触",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取包围盒",
      "ret": "包围盒",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取最近点包围盒",
      "ret": "向量3",
      "params": "向量3 位置"
    },
    {
      "kind": "method",
      "name": "取附加刚体",
      "ret": "刚体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最小",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最大",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取共享网格",
      "ret": "网格",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设共享网格",
      "ret": "无",
      "params": "网格 值"
    },
    {
      "kind": "method",
      "name": "取凸",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设凸",
      "ret": "无",
      "params": "真假 值"
    }
  ],
  "格网": [
    {
      "kind": "method",
      "name": "取单元格大小",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设单元格大小",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取单元格间距",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设单元格间距",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取单元格布局",
      "ret": "格网布局",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设单元格布局",
      "ret": "无",
      "params": "格网布局 值"
    },
    {
      "kind": "method",
      "name": "取单元格透视",
      "ret": "格网透视",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设单元格透视",
      "ret": "无",
      "params": "格网透视 值"
    },
    {
      "kind": "method",
      "name": "世界转单元格",
      "ret": "向量3整数",
      "params": "向量3 位置"
    },
    {
      "kind": "method",
      "name": "单元格转世界",
      "ret": "向量3",
      "params": "向量3整数 单元格"
    }
  ],
  "瓦片": [],
  "瓦片地图": [
    {
      "kind": "method",
      "name": "取瓦片",
      "ret": "瓦片",
      "params": "向量3整数 位置"
    },
    {
      "kind": "method",
      "name": "设瓦片",
      "ret": "无",
      "params": "向量3整数 位置, 瓦片 值"
    },
    {
      "kind": "method",
      "name": "取瓦片颜色",
      "ret": "颜色",
      "params": "向量3整数 位置"
    },
    {
      "kind": "method",
      "name": "设瓦片颜色",
      "ret": "无",
      "params": "向量3整数 位置, 颜色 值"
    },
    {
      "kind": "method",
      "name": "清除所有瓦片",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "刷新所有瓦片",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "刷新瓦片",
      "ret": "无",
      "params": "向量3整数 位置"
    },
    {
      "kind": "method",
      "name": "压缩瓦片边界",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取颜色",
      "ret": "颜色",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设颜色",
      "ret": "无",
      "params": "颜色 值"
    },
    {
      "kind": "method",
      "name": "取瓦片锚点",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设瓦片锚点",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取瓦片方向",
      "ret": "瓦片方向",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设瓦片方向",
      "ret": "无",
      "params": "瓦片方向 值"
    },
    {
      "kind": "method",
      "name": "世界转单元格",
      "ret": "向量3整数",
      "params": "向量3 位置"
    },
    {
      "kind": "method",
      "name": "单元格转世界",
      "ret": "向量3",
      "params": "向量3整数 单元格"
    },
    {
      "kind": "method",
      "name": "取单元格中心世界",
      "ret": "向量3",
      "params": "向量3整数 单元格"
    }
  ],
  "瓦片地图渲染器": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取可见",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取排序层名称",
      "ret": "文本",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序层名称",
      "ret": "无",
      "params": "文本 值"
    },
    {
      "kind": "method",
      "name": "取排序层ID",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序层ID",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取动态遮挡",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设动态遮挡",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取材质",
      "ret": "材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设材质",
      "ret": "无",
      "params": "材质 值"
    },
    {
      "kind": "method",
      "name": "取共享材质",
      "ret": "材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设共享材质",
      "ret": "无",
      "params": "材质 值"
    },
    {
      "kind": "method",
      "name": "取材质槽数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取材质槽",
      "ret": "材质",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "设材质槽",
      "ret": "无",
      "params": "整数 索引, 材质 值"
    },
    {
      "kind": "method",
      "name": "设属性块",
      "ret": "无",
      "params": "材质属性块 值"
    },
    {
      "kind": "method",
      "name": "取属性块",
      "ret": "无",
      "params": "材质属性块 值"
    },
    {
      "kind": "method",
      "name": "取阴影投射",
      "ret": "阴影投射",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阴影投射",
      "ret": "无",
      "params": "阴影投射 值"
    },
    {
      "kind": "method",
      "name": "取光照探针",
      "ret": "光照探针",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设光照探针",
      "ret": "无",
      "params": "光照探针 值"
    },
    {
      "kind": "method",
      "name": "取反射探针",
      "ret": "反射探针用法",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设反射探针",
      "ret": "无",
      "params": "反射探针用法 值"
    },
    {
      "kind": "method",
      "name": "取光照探针用法",
      "ret": "光照探针",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设光照探针用法",
      "ret": "无",
      "params": "光照探针 值"
    },
    {
      "kind": "method",
      "name": "取反射探针用法",
      "ret": "反射探针用法",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设反射探针用法",
      "ret": "无",
      "params": "反射探针用法 值"
    },
    {
      "kind": "method",
      "name": "取接收阴影",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设接收阴影",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取排序顺序",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序顺序",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取包围盒中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最小",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最大",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取瓦片渲染模式",
      "ret": "瓦片渲染模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设瓦片渲染模式",
      "ret": "无",
      "params": "瓦片渲染模式 值"
    }
  ],
  "瓦片地图碰撞体": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取是触发器",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设是触发器",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取包围盒中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最小",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最大",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取物理材质2D",
      "ret": "物理材质2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质2D",
      "ret": "无",
      "params": "物理材质2D 值"
    },
    {
      "kind": "method",
      "name": "取物理材质实例2D",
      "ret": "物理材质2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质实例2D",
      "ret": "无",
      "params": "物理材质2D 值"
    },
    {
      "kind": "method",
      "name": "取密度2D",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设密度2D",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取被复合使用2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设被复合使用2D",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取被效应器使用2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设被效应器使用2D",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取附加刚体2D",
      "ret": "刚体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取形状数量2D",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒2D",
      "ret": "包围盒",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取最近点2D",
      "ret": "向量2",
      "params": "向量2 位置"
    },
    {
      "kind": "method",
      "name": "取偏移2D",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设偏移2D",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取使用Delaunay网格",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用Delaunay网格",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取最大瓦片变化数",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设最大瓦片变化数",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取挤出因子",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设挤出因子",
      "ret": "无",
      "params": "浮点数 值"
    }
  ],
  "盒碰撞体": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取是触发器",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设是触发器",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取物理材质",
      "ret": "物理材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质",
      "ret": "无",
      "params": "物理材质 值"
    },
    {
      "kind": "method",
      "name": "取物理材质实例",
      "ret": "物理材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质实例",
      "ret": "无",
      "params": "物理材质 值"
    },
    {
      "kind": "method",
      "name": "取接触偏移",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设接触偏移",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取提供接触",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设提供接触",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取包围盒",
      "ret": "包围盒",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取最近点包围盒",
      "ret": "向量3",
      "params": "向量3 位置"
    },
    {
      "kind": "method",
      "name": "取附加刚体",
      "ret": "刚体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最小",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最大",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取盒子尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设盒子尺寸",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取盒子中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设盒子中心",
      "ret": "无",
      "params": "向量3 值"
    }
  ],
  "球碰撞体": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取是触发器",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设是触发器",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取物理材质",
      "ret": "物理材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质",
      "ret": "无",
      "params": "物理材质 值"
    },
    {
      "kind": "method",
      "name": "取物理材质实例",
      "ret": "物理材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质实例",
      "ret": "无",
      "params": "物理材质 值"
    },
    {
      "kind": "method",
      "name": "取接触偏移",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设接触偏移",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取提供接触",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设提供接触",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取包围盒",
      "ret": "包围盒",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取最近点包围盒",
      "ret": "向量3",
      "params": "向量3 位置"
    },
    {
      "kind": "method",
      "name": "取附加刚体",
      "ret": "刚体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最小",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最大",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取球半径",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设球半径",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取球中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设球中心",
      "ret": "无",
      "params": "向量3 值"
    }
  ],
  "胶囊碰撞体": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取是触发器",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设是触发器",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取物理材质",
      "ret": "物理材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质",
      "ret": "无",
      "params": "物理材质 值"
    },
    {
      "kind": "method",
      "name": "取物理材质实例",
      "ret": "物理材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质实例",
      "ret": "无",
      "params": "物理材质 值"
    },
    {
      "kind": "method",
      "name": "取接触偏移",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设接触偏移",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取提供接触",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设提供接触",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取包围盒",
      "ret": "包围盒",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取最近点包围盒",
      "ret": "向量3",
      "params": "向量3 位置"
    },
    {
      "kind": "method",
      "name": "取附加刚体",
      "ret": "刚体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最小",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最大",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取胶囊半径",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设胶囊半径",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取胶囊高度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设胶囊高度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取胶囊中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设胶囊中心",
      "ret": "无",
      "params": "向量3 值"
    }
  ],
  "轮碰撞体": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取是触发器",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设是触发器",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取物理材质",
      "ret": "物理材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质",
      "ret": "无",
      "params": "物理材质 值"
    },
    {
      "kind": "method",
      "name": "取物理材质实例",
      "ret": "物理材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设物理材质实例",
      "ret": "无",
      "params": "物理材质 值"
    },
    {
      "kind": "method",
      "name": "取接触偏移",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设接触偏移",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取提供接触",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设提供接触",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取包围盒",
      "ret": "包围盒",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取最近点包围盒",
      "ret": "向量3",
      "params": "向量3 位置"
    },
    {
      "kind": "method",
      "name": "取附加刚体",
      "ret": "刚体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最小",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最大",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取轮半径",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设轮半径",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取悬挂距离",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设悬挂距离",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取轮质量",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设轮质量",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取马达扭矩",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设马达扭矩",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取刹车扭矩",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设刹车扭矩",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取转向角",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设转向角",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取转速",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取接地",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取悬挂弹簧",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设悬挂弹簧",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取悬挂阻尼",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设悬挂阻尼",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取悬挂目标位置",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设悬挂目标位置",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取前进摩擦刚度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设前进摩擦刚度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取侧向摩擦刚度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设侧向摩擦刚度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取车轮阻尼率",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设车轮阻尼率",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取力应用点距离",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设力应用点距离",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取车轮中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设车轮中心",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取车轮世界位置",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取车轮世界旋转",
      "ret": "四元数",
      "params": ""
    }
  ],
  "关节": [
    {
      "kind": "method",
      "name": "取连接刚体",
      "ret": "刚体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接刚体",
      "ret": "无",
      "params": "刚体 值"
    },
    {
      "kind": "method",
      "name": "取锚点",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设锚点",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取连接锚点",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接锚点",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取轴",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设轴",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取自动配置连接",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设自动配置连接",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取启用碰撞",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用碰撞",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取启用预处理",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用预处理",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取断裂力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取断裂扭矩",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂扭矩",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取质量比例",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设质量比例",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取连接质量比例",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接质量比例",
      "ret": "无",
      "params": "浮点数 值"
    }
  ],
  "铰链关节": [
    {
      "kind": "method",
      "name": "取连接刚体",
      "ret": "刚体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接刚体",
      "ret": "无",
      "params": "刚体 值"
    },
    {
      "kind": "method",
      "name": "取锚点",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设锚点",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取连接锚点",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接锚点",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取轴",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设轴",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取自动配置连接",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设自动配置连接",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取启用碰撞",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用碰撞",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取启用预处理",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用预处理",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取断裂力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取断裂扭矩",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂扭矩",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取质量比例",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设质量比例",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取连接质量比例",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接质量比例",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取使用马达",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用马达",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取马达力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设马达力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取马达速度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设马达速度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取使用弹簧",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用弹簧",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取弹簧力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设弹簧力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取弹簧阻尼",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设弹簧阻尼",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取使用限制",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用限制",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取最小角度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设最小角度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取最大角度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设最大角度",
      "ret": "无",
      "params": "浮点数 值"
    }
  ],
  "弹簧关节": [
    {
      "kind": "method",
      "name": "取连接刚体",
      "ret": "刚体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接刚体",
      "ret": "无",
      "params": "刚体 值"
    },
    {
      "kind": "method",
      "name": "取锚点",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设锚点",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取连接锚点",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接锚点",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取轴",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设轴",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取自动配置连接",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设自动配置连接",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取启用碰撞",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用碰撞",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取启用预处理",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用预处理",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取断裂力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取断裂扭矩",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂扭矩",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取质量比例",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设质量比例",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取连接质量比例",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接质量比例",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取弹簧",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设弹簧",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取阻尼",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阻尼",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取最小距离",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设最小距离",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取最大距离",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设最大距离",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取容差",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设容差",
      "ret": "无",
      "params": "浮点数 值"
    }
  ],
  "固定关节": [
    {
      "kind": "method",
      "name": "取连接刚体",
      "ret": "刚体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接刚体",
      "ret": "无",
      "params": "刚体 值"
    },
    {
      "kind": "method",
      "name": "取锚点",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设锚点",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取连接锚点",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接锚点",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取轴",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设轴",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取自动配置连接",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设自动配置连接",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取启用碰撞",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用碰撞",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取启用预处理",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用预处理",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取断裂力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取断裂扭矩",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂扭矩",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取质量比例",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设质量比例",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取连接质量比例",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接质量比例",
      "ret": "无",
      "params": "浮点数 值"
    }
  ],
  "角色关节": [
    {
      "kind": "method",
      "name": "取连接刚体",
      "ret": "刚体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接刚体",
      "ret": "无",
      "params": "刚体 值"
    },
    {
      "kind": "method",
      "name": "取锚点",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设锚点",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取连接锚点",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接锚点",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取轴",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设轴",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取自动配置连接",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设自动配置连接",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取启用碰撞",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用碰撞",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取启用预处理",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用预处理",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取断裂力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取断裂扭矩",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂扭矩",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取质量比例",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设质量比例",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取连接质量比例",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接质量比例",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取摆动轴",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设摆动轴",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取低扭曲限制",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设低扭曲限制",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取高扭曲限制",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设高扭曲限制",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取摆动1限制",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设摆动1限制",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取摆动2限制",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设摆动2限制",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取启用投影",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用投影",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取投影距离",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设投影距离",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取投影角度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设投影角度",
      "ret": "无",
      "params": "浮点数 值"
    }
  ],
  "可配置关节": [
    {
      "kind": "method",
      "name": "取连接刚体",
      "ret": "刚体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接刚体",
      "ret": "无",
      "params": "刚体 值"
    },
    {
      "kind": "method",
      "name": "取锚点",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设锚点",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取连接锚点",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接锚点",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取轴",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设轴",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取自动配置连接",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设自动配置连接",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取启用碰撞",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用碰撞",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取启用预处理",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用预处理",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取断裂力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取断裂扭矩",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂扭矩",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取质量比例",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设质量比例",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取连接质量比例",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接质量比例",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取X运动",
      "ret": "关节运动",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设X运动",
      "ret": "无",
      "params": "关节运动 值"
    },
    {
      "kind": "method",
      "name": "取Y运动",
      "ret": "关节运动",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设Y运动",
      "ret": "无",
      "params": "关节运动 值"
    },
    {
      "kind": "method",
      "name": "取Z运动",
      "ret": "关节运动",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设Z运动",
      "ret": "无",
      "params": "关节运动 值"
    },
    {
      "kind": "method",
      "name": "取角X运动",
      "ret": "关节运动",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设角X运动",
      "ret": "无",
      "params": "关节运动 值"
    },
    {
      "kind": "method",
      "name": "取角Y运动",
      "ret": "关节运动",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设角Y运动",
      "ret": "无",
      "params": "关节运动 值"
    },
    {
      "kind": "method",
      "name": "取角Z运动",
      "ret": "关节运动",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设角Z运动",
      "ret": "无",
      "params": "关节运动 值"
    },
    {
      "kind": "method",
      "name": "取线性限制",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设线性限制",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取角X下限",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设角X下限",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取角X上限",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设角X上限",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取角Y限制",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设角Y限制",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取角Z限制",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设角Z限制",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取角X驱动",
      "ret": "关节驱动",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设角X驱动",
      "ret": "无",
      "params": "关节驱动 值"
    },
    {
      "kind": "method",
      "name": "取角YZ驱动",
      "ret": "关节驱动",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设角YZ驱动",
      "ret": "无",
      "params": "关节驱动 值"
    },
    {
      "kind": "method",
      "name": "取球面驱动",
      "ret": "关节驱动",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设球面驱动",
      "ret": "无",
      "params": "关节驱动 值"
    },
    {
      "kind": "method",
      "name": "取旋转驱动模式",
      "ret": "旋转驱动模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设旋转驱动模式",
      "ret": "无",
      "params": "旋转驱动模式 值"
    },
    {
      "kind": "method",
      "name": "取目标位置",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设目标位置",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取目标旋转",
      "ret": "四元数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设目标旋转",
      "ret": "无",
      "params": "四元数 值"
    },
    {
      "kind": "method",
      "name": "取次要轴",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设次要轴",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取在世界空间配置",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设在世界空间配置",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取交换刚体",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设交换刚体",
      "ret": "无",
      "params": "真假 值"
    }
  ],
  "关节2D": [
    {
      "kind": "method",
      "name": "取连接刚体2D",
      "ret": "刚体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接刚体2D",
      "ret": "无",
      "params": "刚体2D 值"
    },
    {
      "kind": "method",
      "name": "取自动配置连接",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设自动配置连接",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取连接锚点2D",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接锚点2D",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取启用碰撞",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用碰撞",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取断裂力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取断裂扭矩",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂扭矩",
      "ret": "无",
      "params": "浮点数 值"
    }
  ],
  "距离关节2D": [
    {
      "kind": "method",
      "name": "取连接刚体2D",
      "ret": "刚体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接刚体2D",
      "ret": "无",
      "params": "刚体2D 值"
    },
    {
      "kind": "method",
      "name": "取自动配置连接",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设自动配置连接",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取连接锚点2D",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接锚点2D",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取启用碰撞",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用碰撞",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取断裂力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取断裂扭矩",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂扭矩",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取关节距离",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设关节距离",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取仅最大距离",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设仅最大距离",
      "ret": "无",
      "params": "真假 值"
    }
  ],
  "弹簧关节2D": [
    {
      "kind": "method",
      "name": "取连接刚体2D",
      "ret": "刚体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接刚体2D",
      "ret": "无",
      "params": "刚体2D 值"
    },
    {
      "kind": "method",
      "name": "取自动配置连接",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设自动配置连接",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取连接锚点2D",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接锚点2D",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取启用碰撞",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用碰撞",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取断裂力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取断裂扭矩",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂扭矩",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取关节距离",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设关节距离",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取弹簧频率",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设弹簧频率",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取弹簧阻尼比",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设弹簧阻尼比",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取自动配置距离",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设自动配置距离",
      "ret": "无",
      "params": "真假 值"
    }
  ],
  "铰链关节2D": [
    {
      "kind": "method",
      "name": "取连接刚体2D",
      "ret": "刚体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接刚体2D",
      "ret": "无",
      "params": "刚体2D 值"
    },
    {
      "kind": "method",
      "name": "取自动配置连接",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设自动配置连接",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取连接锚点2D",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接锚点2D",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取启用碰撞",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用碰撞",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取断裂力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取断裂扭矩",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂扭矩",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取使用限制2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用限制2D",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取限制2D最小",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设限制2D最小",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取限制2D最大",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设限制2D最大",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取使用马达2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用马达2D",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取马达2D速度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设马达2D速度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取马达2D最大扭矩",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设马达2D最大扭矩",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取关节角度2D",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取关节速度2D",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取参考角度2D",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设参考角度2D",
      "ret": "无",
      "params": "浮点数 值"
    }
  ],
  "滑动关节2D": [
    {
      "kind": "method",
      "name": "取连接刚体2D",
      "ret": "刚体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接刚体2D",
      "ret": "无",
      "params": "刚体2D 值"
    },
    {
      "kind": "method",
      "name": "取自动配置连接",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设自动配置连接",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取连接锚点2D",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接锚点2D",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取启用碰撞",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用碰撞",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取断裂力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取断裂扭矩",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂扭矩",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取角度2D",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设角度2D",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取使用限制2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用限制2D",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取限制2D最小",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设限制2D最小",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取限制2D最大",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设限制2D最大",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取使用马达2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用马达2D",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取马达2D速度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设马达2D速度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取马达2D最大扭矩",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设马达2D最大扭矩",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取关节平移2D",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取关节速度2D",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取参考角度2D",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设参考角度2D",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取自动配置角度2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设自动配置角度2D",
      "ret": "无",
      "params": "真假 值"
    }
  ],
  "车轮关节2D": [
    {
      "kind": "method",
      "name": "取连接刚体2D",
      "ret": "刚体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接刚体2D",
      "ret": "无",
      "params": "刚体2D 值"
    },
    {
      "kind": "method",
      "name": "取自动配置连接",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设自动配置连接",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取连接锚点2D",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接锚点2D",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取启用碰撞",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用碰撞",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取断裂力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取断裂扭矩",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂扭矩",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取使用马达2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用马达2D",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取马达2D速度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设马达2D速度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取马达2D最大扭矩",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设马达2D最大扭矩",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取马达扭矩2D",
      "ret": "浮点数",
      "params": "浮点数 时间步"
    },
    {
      "kind": "method",
      "name": "取使用弹簧2D",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用弹簧2D",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取悬挂2D阻尼",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设悬挂2D阻尼",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取悬挂2D频率",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设悬挂2D频率",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取悬挂2D角度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设悬挂2D角度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取关节平移2D",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取关节速度2D",
      "ret": "浮点数",
      "params": ""
    }
  ],
  "固定关节2D": [
    {
      "kind": "method",
      "name": "取连接刚体2D",
      "ret": "刚体2D",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接刚体2D",
      "ret": "无",
      "params": "刚体2D 值"
    },
    {
      "kind": "method",
      "name": "取自动配置连接",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设自动配置连接",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取连接锚点2D",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设连接锚点2D",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取启用碰撞",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用碰撞",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取断裂力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取断裂扭矩",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设断裂扭矩",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取固定阻尼2D",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设固定阻尼2D",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取固定频率2D",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设固定频率2D",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取参考角度2D",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设参考角度2D",
      "ret": "无",
      "params": "浮点数 值"
    }
  ],
  "碰撞": [
    {
      "kind": "method",
      "name": "取对象",
      "ret": "游戏对象",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取碰撞体组件",
      "ret": "碰撞体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取刚体组件",
      "ret": "刚体",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取相对速度",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取碰撞冲量",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取接触数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取接触点",
      "ret": "向量3",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "取接触法线",
      "ret": "向量3",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "取接触分离距离",
      "ret": "浮点数",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "取接触此碰撞体",
      "ret": "碰撞体",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "取接触其他碰撞体",
      "ret": "碰撞体",
      "params": "整数 索引"
    }
  ],
  "渲染器": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取可见",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取排序层名称",
      "ret": "文本",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序层名称",
      "ret": "无",
      "params": "文本 值"
    },
    {
      "kind": "method",
      "name": "取排序层ID",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序层ID",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取动态遮挡",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设动态遮挡",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取材质",
      "ret": "材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设材质",
      "ret": "无",
      "params": "材质 值"
    },
    {
      "kind": "method",
      "name": "取共享材质",
      "ret": "材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设共享材质",
      "ret": "无",
      "params": "材质 值"
    },
    {
      "kind": "method",
      "name": "取材质槽数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取材质槽",
      "ret": "材质",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "设材质槽",
      "ret": "无",
      "params": "整数 索引, 材质 值"
    },
    {
      "kind": "method",
      "name": "设属性块",
      "ret": "无",
      "params": "材质属性块 值"
    },
    {
      "kind": "method",
      "name": "取属性块",
      "ret": "无",
      "params": "材质属性块 值"
    },
    {
      "kind": "method",
      "name": "取阴影投射",
      "ret": "阴影投射",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阴影投射",
      "ret": "无",
      "params": "阴影投射 值"
    },
    {
      "kind": "method",
      "name": "取光照探针",
      "ret": "光照探针",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设光照探针",
      "ret": "无",
      "params": "光照探针 值"
    },
    {
      "kind": "method",
      "name": "取反射探针",
      "ret": "反射探针用法",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设反射探针",
      "ret": "无",
      "params": "反射探针用法 值"
    },
    {
      "kind": "method",
      "name": "取光照探针用法",
      "ret": "光照探针",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设光照探针用法",
      "ret": "无",
      "params": "光照探针 值"
    },
    {
      "kind": "method",
      "name": "取反射探针用法",
      "ret": "反射探针用法",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设反射探针用法",
      "ret": "无",
      "params": "反射探针用法 值"
    },
    {
      "kind": "method",
      "name": "取接收阴影",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设接收阴影",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取排序顺序",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序顺序",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取包围盒中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最小",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最大",
      "ret": "向量3",
      "params": ""
    }
  ],
  "包围盒": [
    {
      "kind": "method",
      "name": "取盒中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设盒中心",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取盒尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设盒尺寸",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取盒最小",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设盒最小",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取盒最大",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设盒最大",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "包含点",
      "ret": "真假",
      "params": "向量3 点"
    },
    {
      "kind": "method",
      "name": "扩展",
      "ret": "无",
      "params": "向量3 量"
    },
    {
      "kind": "method",
      "name": "加密点",
      "ret": "无",
      "params": "向量3 点"
    },
    {
      "kind": "method",
      "name": "设定最小最大",
      "ret": "无",
      "params": "向量3 最小, 向量3 最大"
    }
  ],
  "网格": [
    {
      "kind": "method",
      "name": "取顶点数",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取顶点",
      "ret": "列表<向量3>",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设顶点",
      "ret": "无",
      "params": "列表<向量3> 值"
    },
    {
      "kind": "method",
      "name": "取三角形",
      "ret": "列表<整数>",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设三角形",
      "ret": "无",
      "params": "列表<整数> 值"
    },
    {
      "kind": "method",
      "name": "取UV",
      "ret": "列表<向量2>",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设UV",
      "ret": "无",
      "params": "列表<向量2> 值"
    },
    {
      "kind": "method",
      "name": "取顶点颜色",
      "ret": "列表<颜色>",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设顶点颜色",
      "ret": "无",
      "params": "列表<颜色> 值"
    },
    {
      "kind": "method",
      "name": "取法线",
      "ret": "列表<向量3>",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设法线",
      "ret": "无",
      "params": "列表<向量3> 值"
    },
    {
      "kind": "method",
      "name": "取切线",
      "ret": "列表<向量4>",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设切线",
      "ret": "无",
      "params": "列表<向量4> 值"
    },
    {
      "kind": "method",
      "name": "取子网格数",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设子网格数",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取子网格三角形",
      "ret": "列表<整数>",
      "params": "整数 子网格"
    },
    {
      "kind": "method",
      "name": "设子网格三角形",
      "ret": "无",
      "params": "整数 子网格, 列表<整数> 值"
    },
    {
      "kind": "method",
      "name": "取索引格式",
      "ret": "索引格式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设索引格式",
      "ret": "无",
      "params": "索引格式 值"
    },
    {
      "kind": "method",
      "name": "标记动态",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒",
      "ret": "包围盒",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设包围盒",
      "ret": "无",
      "params": "包围盒 值"
    },
    {
      "kind": "method",
      "name": "取名称",
      "ret": "文本",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设名称",
      "ret": "无",
      "params": "文本 值"
    },
    {
      "kind": "method",
      "name": "重新计算法线",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "重新计算切线",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "重新计算包围盒",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "清除",
      "ret": "无",
      "params": ""
    }
  ],
  "网格过滤器": [
    {
      "kind": "method",
      "name": "取网格",
      "ret": "网格",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设网格",
      "ret": "无",
      "params": "网格 值"
    },
    {
      "kind": "method",
      "name": "取共享网格",
      "ret": "网格",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设共享网格",
      "ret": "无",
      "params": "网格 值"
    }
  ],
  "网格渲染器": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取可见",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取排序层名称",
      "ret": "文本",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序层名称",
      "ret": "无",
      "params": "文本 值"
    },
    {
      "kind": "method",
      "name": "取排序层ID",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序层ID",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取动态遮挡",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设动态遮挡",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取材质",
      "ret": "材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设材质",
      "ret": "无",
      "params": "材质 值"
    },
    {
      "kind": "method",
      "name": "取共享材质",
      "ret": "材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设共享材质",
      "ret": "无",
      "params": "材质 值"
    },
    {
      "kind": "method",
      "name": "取材质槽数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取材质槽",
      "ret": "材质",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "设材质槽",
      "ret": "无",
      "params": "整数 索引, 材质 值"
    },
    {
      "kind": "method",
      "name": "设属性块",
      "ret": "无",
      "params": "材质属性块 值"
    },
    {
      "kind": "method",
      "name": "取属性块",
      "ret": "无",
      "params": "材质属性块 值"
    },
    {
      "kind": "method",
      "name": "取阴影投射",
      "ret": "阴影投射",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阴影投射",
      "ret": "无",
      "params": "阴影投射 值"
    },
    {
      "kind": "method",
      "name": "取光照探针",
      "ret": "光照探针",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设光照探针",
      "ret": "无",
      "params": "光照探针 值"
    },
    {
      "kind": "method",
      "name": "取反射探针",
      "ret": "反射探针用法",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设反射探针",
      "ret": "无",
      "params": "反射探针用法 值"
    },
    {
      "kind": "method",
      "name": "取光照探针用法",
      "ret": "光照探针",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设光照探针用法",
      "ret": "无",
      "params": "光照探针 值"
    },
    {
      "kind": "method",
      "name": "取反射探针用法",
      "ret": "反射探针用法",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设反射探针用法",
      "ret": "无",
      "params": "反射探针用法 值"
    },
    {
      "kind": "method",
      "name": "取接收阴影",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设接收阴影",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取排序顺序",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序顺序",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取包围盒中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最小",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最大",
      "ret": "向量3",
      "params": ""
    }
  ],
  "蒙皮网格渲染器": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取可见",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取排序层名称",
      "ret": "文本",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序层名称",
      "ret": "无",
      "params": "文本 值"
    },
    {
      "kind": "method",
      "name": "取排序层ID",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序层ID",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取动态遮挡",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设动态遮挡",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取材质",
      "ret": "材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设材质",
      "ret": "无",
      "params": "材质 值"
    },
    {
      "kind": "method",
      "name": "取共享材质",
      "ret": "材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设共享材质",
      "ret": "无",
      "params": "材质 值"
    },
    {
      "kind": "method",
      "name": "取材质槽数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取材质槽",
      "ret": "材质",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "设材质槽",
      "ret": "无",
      "params": "整数 索引, 材质 值"
    },
    {
      "kind": "method",
      "name": "设属性块",
      "ret": "无",
      "params": "材质属性块 值"
    },
    {
      "kind": "method",
      "name": "取属性块",
      "ret": "无",
      "params": "材质属性块 值"
    },
    {
      "kind": "method",
      "name": "取阴影投射",
      "ret": "阴影投射",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阴影投射",
      "ret": "无",
      "params": "阴影投射 值"
    },
    {
      "kind": "method",
      "name": "取光照探针",
      "ret": "光照探针",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设光照探针",
      "ret": "无",
      "params": "光照探针 值"
    },
    {
      "kind": "method",
      "name": "取反射探针",
      "ret": "反射探针用法",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设反射探针",
      "ret": "无",
      "params": "反射探针用法 值"
    },
    {
      "kind": "method",
      "name": "取光照探针用法",
      "ret": "光照探针",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设光照探针用法",
      "ret": "无",
      "params": "光照探针 值"
    },
    {
      "kind": "method",
      "name": "取反射探针用法",
      "ret": "反射探针用法",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设反射探针用法",
      "ret": "无",
      "params": "反射探针用法 值"
    },
    {
      "kind": "method",
      "name": "取接收阴影",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设接收阴影",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取排序顺序",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序顺序",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取包围盒中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最小",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最大",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取共享网格",
      "ret": "网格",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设共享网格",
      "ret": "无",
      "params": "网格 值"
    },
    {
      "kind": "method",
      "name": "取根骨骼",
      "ret": "变换",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设根骨骼",
      "ret": "无",
      "params": "变换 值"
    },
    {
      "kind": "method",
      "name": "取更新关闭屏幕",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设更新关闭屏幕",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取局部包围盒",
      "ret": "包围盒",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设局部包围盒",
      "ret": "无",
      "params": "包围盒 值"
    },
    {
      "kind": "method",
      "name": "取蒙皮质量",
      "ret": "蒙皮质量",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设蒙皮质量",
      "ret": "无",
      "params": "蒙皮质量 值"
    },
    {
      "kind": "method",
      "name": "取混合形状数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取混合形状名称",
      "ret": "文本",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "取混合形状索引",
      "ret": "整数",
      "params": "文本 名称"
    },
    {
      "kind": "method",
      "name": "取混合形状权重",
      "ret": "浮点数",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "设混合形状权重",
      "ret": "无",
      "params": "整数 索引, 浮点数 值"
    }
  ],
  "布料": [
    {
      "kind": "method",
      "name": "取布料启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设布料启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取布料阻尼",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设布料阻尼",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取布料刚度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设布料刚度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取布料弯曲刚度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设布料弯曲刚度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取布料拉伸刚度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设布料拉伸刚度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取布料摩擦力",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设布料摩擦力",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取布料碰撞质量",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设布料碰撞质量",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取布料外部加速度",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设布料外部加速度",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取布料随机加速度",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设布料随机加速度",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取布料使用重力",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设布料使用重力",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取布料自碰撞距离",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设布料自碰撞距离",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取布料自碰撞刚度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设布料自碰撞刚度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取布料睡眠阈值",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设布料睡眠阈值",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取布料求解器频率",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设布料求解器频率",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取布料世界速度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设布料世界速度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取布料世界加速度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设布料世界加速度",
      "ret": "无",
      "params": "浮点数 值"
    }
  ],
  "反射探针": [
    {
      "kind": "method",
      "name": "取探针强度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设探针强度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取探针范围",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设探针范围",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取探针中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设探针中心",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取探针分辨率",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设探针分辨率",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取探针盒投影",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设探针盒投影",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取探针裁剪面近",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设探针裁剪面近",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取探针裁剪面远",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设探针裁剪面远",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取探针阴影距离",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设探针阴影距离",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取探针清除标志",
      "ret": "反射探针清除",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设探针清除标志",
      "ret": "无",
      "params": "反射探针清除 值"
    },
    {
      "kind": "method",
      "name": "取探针背景色",
      "ret": "颜色",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设探针背景色",
      "ret": "无",
      "params": "颜色 值"
    },
    {
      "kind": "method",
      "name": "取探针时间切片模式",
      "ret": "反射探针时间切片",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设探针时间切片模式",
      "ret": "无",
      "params": "反射探针时间切片 值"
    },
    {
      "kind": "method",
      "name": "取探针刷新模式",
      "ret": "反射探针刷新模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设探针刷新模式",
      "ret": "无",
      "params": "反射探针刷新模式 值"
    },
    {
      "kind": "method",
      "name": "取探针模式",
      "ret": "反射探针模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设探针模式",
      "ret": "无",
      "params": "反射探针模式 值"
    },
    {
      "kind": "method",
      "name": "取探针HDR",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设探针HDR",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取探针混合距离",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设探针混合距离",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取探针重要性",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设探针重要性",
      "ret": "无",
      "params": "整数 值"
    }
  ],
  "画布渲染器": [
    {
      "kind": "method",
      "name": "取剔除透明",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设剔除透明",
      "ret": "无",
      "params": "真假 值"
    }
  ],
  "材质": [
    {
      "kind": "method",
      "name": "取颜色",
      "ret": "颜色",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设颜色",
      "ret": "无",
      "params": "颜色 值"
    },
    {
      "kind": "method",
      "name": "取主纹理",
      "ret": "纹理",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设主纹理",
      "ret": "无",
      "params": "纹理 值"
    },
    {
      "kind": "method",
      "name": "取主纹理偏移",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设主纹理偏移",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取主纹理缩放",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设主纹理缩放",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取着色器",
      "ret": "着色器",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设着色器",
      "ret": "无",
      "params": "着色器 值"
    },
    {
      "kind": "method",
      "name": "取渲染队列",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设渲染队列",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取材质浮点",
      "ret": "浮点数",
      "params": "文本 名称"
    },
    {
      "kind": "method",
      "name": "设材质浮点",
      "ret": "无",
      "params": "文本 名称, 浮点数 值"
    },
    {
      "kind": "method",
      "name": "取材质颜色",
      "ret": "颜色",
      "params": "文本 名称"
    },
    {
      "kind": "method",
      "name": "设材质颜色",
      "ret": "无",
      "params": "文本 名称, 颜色 值"
    },
    {
      "kind": "method",
      "name": "取材质向量",
      "ret": "向量4",
      "params": "文本 名称"
    },
    {
      "kind": "method",
      "name": "设材质向量",
      "ret": "无",
      "params": "文本 名称, 向量4 值"
    },
    {
      "kind": "method",
      "name": "取材质纹理",
      "ret": "纹理",
      "params": "文本 名称"
    },
    {
      "kind": "method",
      "name": "设材质纹理",
      "ret": "无",
      "params": "文本 名称, 纹理 值"
    },
    {
      "kind": "method",
      "name": "取材质关键字启用",
      "ret": "真假",
      "params": "文本 名称"
    },
    {
      "kind": "method",
      "name": "启用材质关键字",
      "ret": "无",
      "params": "文本 名称"
    },
    {
      "kind": "method",
      "name": "禁用材质关键字",
      "ret": "无",
      "params": "文本 名称"
    }
  ],
  "材质属性块": [
    {
      "kind": "method",
      "name": "清除属性",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取属性浮点",
      "ret": "浮点数",
      "params": "文本 名称"
    },
    {
      "kind": "method",
      "name": "设属性浮点",
      "ret": "无",
      "params": "文本 名称, 浮点数 值"
    },
    {
      "kind": "method",
      "name": "取属性颜色",
      "ret": "颜色",
      "params": "文本 名称"
    },
    {
      "kind": "method",
      "name": "设属性颜色",
      "ret": "无",
      "params": "文本 名称, 颜色 值"
    },
    {
      "kind": "method",
      "name": "取属性向量",
      "ret": "向量4",
      "params": "文本 名称"
    },
    {
      "kind": "method",
      "name": "设属性向量",
      "ret": "无",
      "params": "文本 名称, 向量4 值"
    },
    {
      "kind": "method",
      "name": "取属性纹理",
      "ret": "纹理",
      "params": "文本 名称"
    },
    {
      "kind": "method",
      "name": "设属性纹理",
      "ret": "无",
      "params": "文本 名称, 纹理 值"
    }
  ],
  "着色器": [],
  "资源包": [
    {
      "kind": "method",
      "name": "卸载",
      "ret": "无",
      "params": "真假 全部"
    }
  ],
  "纹理": [
    {
      "kind": "method",
      "name": "取纹理宽度",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取纹理高度",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取纹理过滤模式",
      "ret": "纹理过滤",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设纹理过滤模式",
      "ret": "无",
      "params": "纹理过滤 值"
    },
    {
      "kind": "method",
      "name": "取纹理环绕模式",
      "ret": "纹理环绕",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设纹理环绕模式",
      "ret": "无",
      "params": "纹理环绕 值"
    },
    {
      "kind": "method",
      "name": "取纹理各向异性",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设纹理各向异性",
      "ret": "无",
      "params": "整数 值"
    }
  ],
  "纹理2D": [
    {
      "kind": "method",
      "name": "取纹理宽度",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取纹理高度",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取纹理过滤模式",
      "ret": "纹理过滤",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设纹理过滤模式",
      "ret": "无",
      "params": "纹理过滤 值"
    },
    {
      "kind": "method",
      "name": "取纹理环绕模式",
      "ret": "纹理环绕",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设纹理环绕模式",
      "ret": "无",
      "params": "纹理环绕 值"
    },
    {
      "kind": "method",
      "name": "取纹理各向异性",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设纹理各向异性",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取宽度",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取高度",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取过滤模式",
      "ret": "纹理过滤",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设过滤模式",
      "ret": "无",
      "params": "纹理过滤 值"
    },
    {
      "kind": "method",
      "name": "取环绕模式",
      "ret": "纹理环绕",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设环绕模式",
      "ret": "无",
      "params": "纹理环绕 值"
    },
    {
      "kind": "method",
      "name": "取各向异性",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设各向异性",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取纹理可读",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取Mipmap数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取纹理格式",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "生成Mipmaps",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取纹理像素",
      "ret": "列表<颜色>",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设纹理像素",
      "ret": "无",
      "params": "列表<颜色> 值"
    },
    {
      "kind": "method",
      "name": "取纹理像素点",
      "ret": "颜色",
      "params": "整数 x, 整数 y"
    },
    {
      "kind": "method",
      "name": "设纹理像素点",
      "ret": "无",
      "params": "整数 x, 整数 y, 颜色 值"
    },
    {
      "kind": "method",
      "name": "应用纹理",
      "ret": "无",
      "params": ""
    }
  ],
  "渲染纹理": [
    {
      "kind": "method",
      "name": "取纹理宽度",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取纹理高度",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取纹理过滤模式",
      "ret": "纹理过滤",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设纹理过滤模式",
      "ret": "无",
      "params": "纹理过滤 值"
    },
    {
      "kind": "method",
      "name": "取纹理环绕模式",
      "ret": "纹理环绕",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设纹理环绕模式",
      "ret": "无",
      "params": "纹理环绕 值"
    },
    {
      "kind": "method",
      "name": "取纹理各向异性",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设纹理各向异性",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取渲染纹理深度",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设渲染纹理深度",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取渲染纹理抗锯齿",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设渲染纹理抗锯齿",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取使用MipMap",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用MipMap",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取启用随机写入",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用随机写入",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取渲染纹理格式",
      "ret": "渲染纹理格式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取渲染纹理有效",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "创建渲染纹理",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "释放渲染纹理",
      "ret": "无",
      "params": ""
    }
  ],
  "视频片段": [],
  "视频播放器": [
    {
      "kind": "method",
      "name": "播放视频",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "暂停视频",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "停止视频",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取视频片段",
      "ret": "视频片段",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设视频片段",
      "ret": "无",
      "params": "视频片段 值"
    },
    {
      "kind": "method",
      "name": "取视频速度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设视频速度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取视频循环",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设视频循环",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取视频播放中",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取视频时间",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设视频时间",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取视频帧",
      "ret": "长整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设视频帧",
      "ret": "无",
      "params": "长整数 值"
    },
    {
      "kind": "method",
      "name": "取视频帧数",
      "ret": "长整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取视频唤醒播放",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设视频唤醒播放",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取视频首帧等待",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设视频首帧等待",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取视频音频轨道数",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取视频音频音量",
      "ret": "浮点数",
      "params": "整数 轨道"
    },
    {
      "kind": "method",
      "name": "设视频音频音量",
      "ret": "无",
      "params": "整数 轨道, 浮点数 值"
    }
  ],
  "排序组": [
    {
      "kind": "method",
      "name": "取排序层名称",
      "ret": "文本",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序层名称",
      "ret": "无",
      "params": "文本 值"
    },
    {
      "kind": "method",
      "name": "取排序顺序",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序顺序",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取排序层ID",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序层ID",
      "ret": "无",
      "params": "整数 值"
    }
  ],
  "精灵图集": [
    {
      "kind": "method",
      "name": "取精灵",
      "ret": "精灵",
      "params": "文本 名称"
    },
    {
      "kind": "method",
      "name": "取精灵数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取绑定为默认",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设绑定为默认",
      "ret": "无",
      "params": "真假 值"
    }
  ],
  "精灵": [
    {
      "kind": "method",
      "name": "取矩形",
      "ret": "矩形",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取精灵边界",
      "ret": "包围盒",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取像素每单位",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取精灵轴心",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取精灵纹理",
      "ret": "纹理2D",
      "params": ""
    }
  ],
  "精灵渲染器": [
    {
      "kind": "method",
      "name": "取可见",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取动态遮挡",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设动态遮挡",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取材质",
      "ret": "材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设材质",
      "ret": "无",
      "params": "材质 值"
    },
    {
      "kind": "method",
      "name": "取共享材质",
      "ret": "材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设共享材质",
      "ret": "无",
      "params": "材质 值"
    },
    {
      "kind": "method",
      "name": "取材质槽数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取材质槽",
      "ret": "材质",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "设材质槽",
      "ret": "无",
      "params": "整数 索引, 材质 值"
    },
    {
      "kind": "method",
      "name": "设属性块",
      "ret": "无",
      "params": "材质属性块 值"
    },
    {
      "kind": "method",
      "name": "取属性块",
      "ret": "无",
      "params": "材质属性块 值"
    },
    {
      "kind": "method",
      "name": "取阴影投射",
      "ret": "阴影投射",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阴影投射",
      "ret": "无",
      "params": "阴影投射 值"
    },
    {
      "kind": "method",
      "name": "取光照探针",
      "ret": "光照探针",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设光照探针",
      "ret": "无",
      "params": "光照探针 值"
    },
    {
      "kind": "method",
      "name": "取反射探针",
      "ret": "反射探针用法",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设反射探针",
      "ret": "无",
      "params": "反射探针用法 值"
    },
    {
      "kind": "method",
      "name": "取光照探针用法",
      "ret": "光照探针",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设光照探针用法",
      "ret": "无",
      "params": "光照探针 值"
    },
    {
      "kind": "method",
      "name": "取反射探针用法",
      "ret": "反射探针用法",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设反射探针用法",
      "ret": "无",
      "params": "反射探针用法 值"
    },
    {
      "kind": "method",
      "name": "取接收阴影",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设接收阴影",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取排序顺序",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序顺序",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取包围盒中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最小",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最大",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取精灵",
      "ret": "精灵",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设精灵",
      "ret": "无",
      "params": "精灵 值"
    },
    {
      "kind": "method",
      "name": "取绘制模式",
      "ret": "精灵绘制",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设绘制模式",
      "ret": "无",
      "params": "精灵绘制 值"
    },
    {
      "kind": "method",
      "name": "取精灵尺寸",
      "ret": "向量2",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设精灵尺寸",
      "ret": "无",
      "params": "向量2 值"
    },
    {
      "kind": "method",
      "name": "取颜色",
      "ret": "颜色",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设颜色",
      "ret": "无",
      "params": "颜色 值"
    },
    {
      "kind": "method",
      "name": "取翻转X",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设翻转X",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取翻转Y",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设翻转Y",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取排序层",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序层",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取排序层名称",
      "ret": "文本",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序层名称",
      "ret": "无",
      "params": "文本 值"
    },
    {
      "kind": "method",
      "name": "取排序层ID",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序层ID",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取遮罩交互",
      "ret": "精灵遮罩",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设遮罩交互",
      "ret": "无",
      "params": "精灵遮罩 值"
    }
  ],
  "粒子系统": [
    {
      "kind": "method",
      "name": "播放粒子",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "停止粒子",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "暂停粒子",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "清空粒子",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取粒子数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取粒子播放中",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "手动发射",
      "ret": "无",
      "params": "整数 数量"
    },
    {
      "kind": "method",
      "name": "取播放速度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设播放速度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取粒子运行",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取粒子暂停",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取粒子停止",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取粒子时间",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "模拟粒子",
      "ret": "无",
      "params": "浮点数 时间, 真假 含子, 真假 重启动"
    },
    {
      "kind": "method",
      "name": "取粒子发射",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子发射",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取粒子循环",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子循环",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取粒子启动速度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子启动速度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取粒子启动寿命",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子启动寿命",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取粒子启动大小",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子启动大小",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取粒子重力影响",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子重力影响",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取粒子启动颜色",
      "ret": "颜色",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子启动颜色",
      "ret": "无",
      "params": "颜色 值"
    },
    {
      "kind": "method",
      "name": "取粒子形状",
      "ret": "粒子形状",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子形状",
      "ret": "无",
      "params": "粒子形状 值"
    },
    {
      "kind": "method",
      "name": "取粒子形状半径",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子形状半径",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取粒子形状角度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子形状角度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取粒子颜色随寿命",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子颜色随寿命",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取粒子颜色渐变",
      "ret": "渐变",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子颜色渐变",
      "ret": "无",
      "params": "渐变 值"
    },
    {
      "kind": "method",
      "name": "取粒子大小随寿命",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子大小随寿命",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取粒子大小曲线",
      "ret": "动画曲线",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子大小曲线",
      "ret": "无",
      "params": "动画曲线 值"
    },
    {
      "kind": "method",
      "name": "取粒子最大数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子最大数量",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取粒子模拟空间",
      "ret": "粒子模拟空间",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子模拟空间",
      "ret": "无",
      "params": "粒子模拟空间 值"
    },
    {
      "kind": "method",
      "name": "取粒子缩放模式",
      "ret": "粒子缩放模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子缩放模式",
      "ret": "无",
      "params": "粒子缩放模式 值"
    },
    {
      "kind": "method",
      "name": "取粒子唤醒播放",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子唤醒播放",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取粒子发射速率",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子发射速率",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取粒子发射距离速率",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子发射距离速率",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取粒子启动旋转",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子启动旋转",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取粒子启动延迟",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子启动延迟",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取粒子预热",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子预热",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取粒子模拟速度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子模拟速度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取粒子持续时间",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取粒子自动随机种子",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子自动随机种子",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取粒子随机种子",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子随机种子",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取粒子停止动作",
      "ret": "粒子停止动作",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子停止动作",
      "ret": "无",
      "params": "粒子停止动作 值"
    },
    {
      "kind": "method",
      "name": "取粒子剔除模式",
      "ret": "粒子剔除模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设粒子剔除模式",
      "ret": "无",
      "params": "粒子剔除模式 值"
    }
  ],
  "线段渲染器": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取可见",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取排序层名称",
      "ret": "文本",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序层名称",
      "ret": "无",
      "params": "文本 值"
    },
    {
      "kind": "method",
      "name": "取排序层ID",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序层ID",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取动态遮挡",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设动态遮挡",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取材质",
      "ret": "材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设材质",
      "ret": "无",
      "params": "材质 值"
    },
    {
      "kind": "method",
      "name": "取共享材质",
      "ret": "材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设共享材质",
      "ret": "无",
      "params": "材质 值"
    },
    {
      "kind": "method",
      "name": "取材质槽数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取材质槽",
      "ret": "材质",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "设材质槽",
      "ret": "无",
      "params": "整数 索引, 材质 值"
    },
    {
      "kind": "method",
      "name": "设属性块",
      "ret": "无",
      "params": "材质属性块 值"
    },
    {
      "kind": "method",
      "name": "取属性块",
      "ret": "无",
      "params": "材质属性块 值"
    },
    {
      "kind": "method",
      "name": "取阴影投射",
      "ret": "阴影投射",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阴影投射",
      "ret": "无",
      "params": "阴影投射 值"
    },
    {
      "kind": "method",
      "name": "取光照探针",
      "ret": "光照探针",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设光照探针",
      "ret": "无",
      "params": "光照探针 值"
    },
    {
      "kind": "method",
      "name": "取反射探针",
      "ret": "反射探针用法",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设反射探针",
      "ret": "无",
      "params": "反射探针用法 值"
    },
    {
      "kind": "method",
      "name": "取光照探针用法",
      "ret": "光照探针",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设光照探针用法",
      "ret": "无",
      "params": "光照探针 值"
    },
    {
      "kind": "method",
      "name": "取反射探针用法",
      "ret": "反射探针用法",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设反射探针用法",
      "ret": "无",
      "params": "反射探针用法 值"
    },
    {
      "kind": "method",
      "name": "取接收阴影",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设接收阴影",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取排序顺序",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序顺序",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取包围盒中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最小",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最大",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取位置数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设位置数量",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取线段位置",
      "ret": "向量3",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "设线段位置",
      "ret": "无",
      "params": "整数 索引, 向量3 值"
    },
    {
      "kind": "method",
      "name": "取宽度倍数",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设宽度倍数",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取纹理模式",
      "ret": "线段纹理模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设纹理模式",
      "ret": "无",
      "params": "线段纹理模式 值"
    },
    {
      "kind": "method",
      "name": "取线段对齐",
      "ret": "线段对齐",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设线段对齐",
      "ret": "无",
      "params": "线段对齐 值"
    },
    {
      "kind": "method",
      "name": "取阴影偏差",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阴影偏差",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取生成光照数据",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设生成光照数据",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取起点宽度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设起点宽度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取终点宽度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设终点宽度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取起点颜色",
      "ret": "颜色",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设起点颜色",
      "ret": "无",
      "params": "颜色 值"
    },
    {
      "kind": "method",
      "name": "取终点颜色",
      "ret": "颜色",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设终点颜色",
      "ret": "无",
      "params": "颜色 值"
    },
    {
      "kind": "method",
      "name": "取颜色渐变",
      "ret": "渐变",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设颜色渐变",
      "ret": "无",
      "params": "渐变 值"
    },
    {
      "kind": "method",
      "name": "取使用世界空间",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设使用世界空间",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取线段循环",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设线段循环",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取线段宽度曲线",
      "ret": "动画曲线",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设线段宽度曲线",
      "ret": "无",
      "params": "动画曲线 值"
    },
    {
      "kind": "method",
      "name": "取线段角顶点数",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设线段角顶点数",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取线段端顶点数",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设线段端顶点数",
      "ret": "无",
      "params": "整数 值"
    }
  ],
  "轨迹渲染器": [
    {
      "kind": "method",
      "name": "取启用",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设启用",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取可见",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取排序层名称",
      "ret": "文本",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序层名称",
      "ret": "无",
      "params": "文本 值"
    },
    {
      "kind": "method",
      "name": "取排序层ID",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序层ID",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取动态遮挡",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设动态遮挡",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取材质",
      "ret": "材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设材质",
      "ret": "无",
      "params": "材质 值"
    },
    {
      "kind": "method",
      "name": "取共享材质",
      "ret": "材质",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设共享材质",
      "ret": "无",
      "params": "材质 值"
    },
    {
      "kind": "method",
      "name": "取材质槽数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取材质槽",
      "ret": "材质",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "设材质槽",
      "ret": "无",
      "params": "整数 索引, 材质 值"
    },
    {
      "kind": "method",
      "name": "设属性块",
      "ret": "无",
      "params": "材质属性块 值"
    },
    {
      "kind": "method",
      "name": "取属性块",
      "ret": "无",
      "params": "材质属性块 值"
    },
    {
      "kind": "method",
      "name": "取阴影投射",
      "ret": "阴影投射",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设阴影投射",
      "ret": "无",
      "params": "阴影投射 值"
    },
    {
      "kind": "method",
      "name": "取光照探针",
      "ret": "光照探针",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设光照探针",
      "ret": "无",
      "params": "光照探针 值"
    },
    {
      "kind": "method",
      "name": "取反射探针",
      "ret": "反射探针用法",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设反射探针",
      "ret": "无",
      "params": "反射探针用法 值"
    },
    {
      "kind": "method",
      "name": "取光照探针用法",
      "ret": "光照探针",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设光照探针用法",
      "ret": "无",
      "params": "光照探针 值"
    },
    {
      "kind": "method",
      "name": "取反射探针用法",
      "ret": "反射探针用法",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设反射探针用法",
      "ret": "无",
      "params": "反射探针用法 值"
    },
    {
      "kind": "method",
      "name": "取接收阴影",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设接收阴影",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取排序顺序",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设排序顺序",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取包围盒中心",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒尺寸",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最小",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取包围盒最大",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取轨迹位置数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取轨迹位置",
      "ret": "向量3",
      "params": "整数 索引"
    },
    {
      "kind": "method",
      "name": "取轨迹时间",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设轨迹时间",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取起点宽度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设起点宽度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取终点宽度",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设终点宽度",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取起点颜色",
      "ret": "颜色",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设起点颜色",
      "ret": "无",
      "params": "颜色 值"
    },
    {
      "kind": "method",
      "name": "取终点颜色",
      "ret": "颜色",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设终点颜色",
      "ret": "无",
      "params": "颜色 值"
    },
    {
      "kind": "method",
      "name": "取颜色渐变",
      "ret": "渐变",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设颜色渐变",
      "ret": "无",
      "params": "渐变 值"
    },
    {
      "kind": "method",
      "name": "取轨迹发射",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设轨迹发射",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取最小顶点距离",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设最小顶点距离",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取轨迹对齐",
      "ret": "线段对齐",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设轨迹对齐",
      "ret": "无",
      "params": "线段对齐 值"
    },
    {
      "kind": "method",
      "name": "取轨迹纹理模式",
      "ret": "线段纹理模式",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设轨迹纹理模式",
      "ret": "无",
      "params": "线段纹理模式 值"
    },
    {
      "kind": "method",
      "name": "取轨迹角顶点数",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设轨迹角顶点数",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取轨迹端顶点数",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设轨迹端顶点数",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "取自动销毁",
      "ret": "真假",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设自动销毁",
      "ret": "无",
      "params": "真假 值"
    },
    {
      "kind": "method",
      "name": "取宽度倍数",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设宽度倍数",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "取时间倍数",
      "ret": "浮点数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设时间倍数",
      "ret": "无",
      "params": "浮点数 值"
    },
    {
      "kind": "method",
      "name": "清除轨迹",
      "ret": "无",
      "params": ""
    }
  ],
  "变换": [
    {
      "kind": "method",
      "name": "看向",
      "ret": "无",
      "params": "向量3 目标"
    },
    {
      "kind": "method",
      "name": "取位置",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设位置",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "设位置和旋转",
      "ret": "无",
      "params": "向量3 位置, 向量3 欧拉角"
    },
    {
      "kind": "method",
      "name": "取局部位置",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设局部位置",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "设局部位置和旋转",
      "ret": "无",
      "params": "向量3 位置, 向量3 欧拉角"
    },
    {
      "kind": "method",
      "name": "取旋转",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设旋转",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取变换朝向",
      "ret": "四元数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设变换朝向",
      "ret": "无",
      "params": "四元数 值"
    },
    {
      "kind": "method",
      "name": "取局部旋转",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设局部旋转",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取局部朝向",
      "ret": "四元数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设局部朝向",
      "ret": "无",
      "params": "四元数 值"
    },
    {
      "kind": "method",
      "name": "取缩放",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设缩放",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取局部缩放",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设局部缩放",
      "ret": "无",
      "params": "向量3 值"
    },
    {
      "kind": "method",
      "name": "取右",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取上",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取前",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "平移",
      "ret": "无",
      "params": "向量3 位移"
    },
    {
      "kind": "method",
      "name": "旋转",
      "ret": "无",
      "params": "向量3 角度"
    },
    {
      "kind": "method",
      "name": "绕点旋转",
      "ret": "无",
      "params": "向量3 点, 向量3 轴, 浮点数 角度"
    },
    {
      "kind": "method",
      "name": "变换方向",
      "ret": "向量3",
      "params": "向量3 方向"
    },
    {
      "kind": "method",
      "name": "逆变换方向",
      "ret": "向量3",
      "params": "向量3 方向"
    },
    {
      "kind": "method",
      "name": "变换向量",
      "ret": "向量3",
      "params": "向量3 向量"
    },
    {
      "kind": "method",
      "name": "逆变换向量",
      "ret": "向量3",
      "params": "向量3 向量"
    },
    {
      "kind": "method",
      "name": "变换点",
      "ret": "向量3",
      "params": "向量3 点"
    },
    {
      "kind": "method",
      "name": "逆变换点",
      "ret": "向量3",
      "params": "向量3 点"
    },
    {
      "kind": "method",
      "name": "取父",
      "ret": "变换",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设父",
      "ret": "无",
      "params": "变换 值"
    },
    {
      "kind": "method",
      "name": "设父并保持位置",
      "ret": "无",
      "params": "变换 值"
    },
    {
      "kind": "method",
      "name": "脱离父级",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取根",
      "ret": "变换",
      "params": ""
    },
    {
      "kind": "method",
      "name": "是子对象",
      "ret": "真假",
      "params": "变换 值"
    },
    {
      "kind": "method",
      "name": "取世界缩放",
      "ret": "向量3",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取子对象变换",
      "ret": "变换",
      "params": "整数 下标"
    },
    {
      "kind": "method",
      "name": "取子对象数量",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "取子对象",
      "ret": "游戏对象",
      "params": "整数 下标"
    },
    {
      "kind": "method",
      "name": "查找子对象",
      "ret": "游戏对象",
      "params": "文本 名称"
    },
    {
      "kind": "method",
      "name": "取兄弟索引",
      "ret": "整数",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设兄弟索引",
      "ret": "无",
      "params": "整数 值"
    },
    {
      "kind": "method",
      "name": "设为首个子对象",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "设为末尾子对象",
      "ret": "无",
      "params": ""
    },
    {
      "kind": "method",
      "name": "脱离所有子级",
      "ret": "无",
      "params": ""
    }
  ]
};
var UNITY_ENUM_MEMBERS = {
  "文本对齐": [
    "左上",
    "上",
    "右上",
    "左",
    "中",
    "右",
    "左下",
    "下",
    "右下"
  ],
  "文本网格对齐": [
    "左",
    "中",
    "右"
  ],
  "字体样式": [
    "常规",
    "粗体",
    "斜体",
    "粗斜体"
  ],
  "水平溢出": [
    "换行",
    "溢出"
  ],
  "垂直溢出": [
    "截断",
    "溢出"
  ],
  "渲染模式": [
    "屏幕覆盖",
    "屏幕相机",
    "世界空间"
  ],
  "图像类型": [
    "简单",
    "切片",
    "平铺",
    "填充"
  ],
  "图像填充方法": [
    "水平",
    "垂直",
    "径向90",
    "径向180",
    "径向360"
  ],
  "精灵绘制": [
    "简单",
    "切片",
    "平铺"
  ],
  "精灵遮罩": [
    "无遮罩交互",
    "仅遮罩内",
    "仅遮罩外"
  ],
  "滚动类型": [
    "不受限",
    "弹性",
    "限制"
  ],
  "音频滚降": [
    "对数",
    "线性",
    "自定义"
  ],
  "阻挡对象": [
    "不阻挡",
    "二维",
    "三维",
    "全部"
  ],
  "内容适配": [
    "不适配",
    "最小尺寸",
    "首选尺寸"
  ],
  "宽高比模式": [
    "不调整",
    "宽度控制高度",
    "高度控制宽度",
    "适应父级",
    "包围父级"
  ],
  "蒙皮质量": [
    "一骨",
    "二骨",
    "四骨"
  ],
  "网格起始角": [
    "左上",
    "右上",
    "左下",
    "右下"
  ],
  "网格起始轴": [
    "水平",
    "垂直"
  ],
  "网格约束": [
    "灵活",
    "按起始轴",
    "固定列数",
    "固定行数"
  ],
  "滑动方向": [
    "从左到右",
    "从右到左",
    "从下到上",
    "从上到下"
  ],
  "滚动条方向": [
    "从左到右",
    "从右到左",
    "从下到上",
    "从上到下"
  ],
  "选择过渡": [
    "无过渡",
    "颜色色调",
    "精灵切换",
    "动画过渡"
  ],
  "导航模式": [
    "无导航",
    "自动",
    "水平",
    "垂直",
    "显式"
  ],
  "画布缩放模式": [
    "恒定像素",
    "随屏幕缩放",
    "恒定物理大小"
  ],
  "屏幕匹配模式": [
    "匹配宽高",
    "匹配高度",
    "匹配宽度"
  ],
  "阴影投射": [
    "关",
    "开",
    "双面",
    "仅阴影"
  ],
  "光照探针": [
    "关",
    "混合探针",
    "使用代理体积",
    "自定义"
  ],
  "反射探针刷新模式": [
    "自动",
    "按需",
    "每帧"
  ],
  "反射探针模式": [
    "烘焙",
    "实时",
    "自定义"
  ],
  "反射探针清除": [
    "天空盒",
    "纯色",
    "不清除"
  ],
  "反射探针时间切片": [
    "全部面一次",
    "单面",
    "不切片"
  ],
  "反射探针用法": [
    "关",
    "混合探针",
    "简单",
    "混合探针和天空盒"
  ],
  "纹理过滤": [
    "点",
    "双线性",
    "三线性"
  ],
  "纹理环绕": [
    "重复",
    "钳制",
    "镜像",
    "镜像一次"
  ],
  "输入框内容类型": [
    "标准",
    "自动纠正",
    "整数数字",
    "小数数字",
    "字母数字",
    "密码",
    "个人姓名",
    "邮箱"
  ],
  "输入框行类型": [
    "单行",
    "多行提交",
    "多行新行"
  ],
  "渐变模式": [
    "混合",
    "固定"
  ],
  "开关过渡": [
    "淡入",
    "无过渡"
  ],
  "挡板适配": [
    "垂直",
    "水平",
    "填充",
    "过扫描",
    "不调整"
  ],
  "相机清除": [
    "天空盒",
    "纯色",
    "深度",
    "无清除"
  ],
  "相机类型": [
    "游戏",
    "场景视图",
    "预览",
    "VR",
    "反射"
  ],
  "深度纹理模式": [
    "关闭",
    "深度",
    "深度法线",
    "运动矢量",
    "深度和运动矢量"
  ],
  "线段纹理模式": [
    "拉伸",
    "平铺",
    "按段分布"
  ],
  "线段对齐": [
    "视图",
    "局部",
    "变换Z"
  ],
  "屏幕方向": [
    "未知",
    "竖屏",
    "竖屏倒置",
    "横屏左",
    "横屏右",
    "自动旋转",
    "自动竖屏",
    "自动横屏"
  ],
  "全屏模式": [
    "独占全屏",
    "全屏窗口",
    "最大化窗口",
    "窗口化"
  ],
  "运行时平台": [
    "窗口播放器",
    "窗口编辑器",
    "安卓",
    "苹果",
    "苹果编辑器",
    "Linux播放器",
    "WebGL",
    "其他"
  ],
  "光标模式": [
    "自动",
    "强制软件"
  ],
  "鼠标锁定模式": [
    "不锁定",
    "锁定",
    "限制"
  ],
  "系统语言": [
    "中文简体",
    "中文繁体",
    "英语",
    "日语",
    "韩语",
    "法语",
    "德语",
    "西班牙语",
    "俄语",
    "葡萄牙语",
    "意大利语",
    "阿拉伯语",
    "未知"
  ],
  "设备类型": [
    "未知",
    "手持",
    "控制台",
    "桌面"
  ],
  "电池状态": [
    "未知",
    "充电中",
    "放电中",
    "未充电",
    "已充满"
  ],
  "网络可达性": [
    "不可达",
    "局域网",
    "运营商数据"
  ],
  "各向异性过滤": [
    "禁用",
    "启用",
    "强制启用"
  ],
  "皮肤权重": [
    "一骨",
    "二骨",
    "四骨",
    "无限制"
  ],
  "雾模式": [
    "线性",
    "指数",
    "指数平方"
  ],
  "触摸阶段": [
    "开始",
    "移动",
    "静止",
    "结束",
    "取消"
  ],
  "刚体插值": [
    "不插值",
    "插值",
    "外推"
  ],
  "力模式": [
    "力",
    "加速度",
    "冲量",
    "速度变化"
  ],
  "力模式2D": [
    "力",
    "冲量"
  ],
  "碰撞检测": [
    "离散",
    "连续",
    "连续动态",
    "连续推测"
  ],
  "刚体约束": [
    "无约束",
    "冻结位置X",
    "冻结位置Y",
    "冻结位置Z",
    "冻结全部位置",
    "冻结旋转X",
    "冻结旋转Y",
    "冻结旋转Z",
    "冻结全部旋转",
    "全部"
  ],
  "刚体约束2D": [
    "无约束2D",
    "冻结位置X2D",
    "冻结位置Y2D",
    "冻结旋转2D",
    "全部2D"
  ],
  "休眠模式2D": [
    "从不休眠2D",
    "启动唤醒2D",
    "启动休眠2D"
  ],
  "关节类型": [
    "固定",
    "移动",
    "旋转",
    "球"
  ],
  "动画更新": [
    "普通",
    "物理",
    "非缩放"
  ],
  "动画剔除": [
    "始终",
    "仅可见",
    "不更新"
  ],
  "动画参数类型": [
    "浮点型",
    "整数型",
    "真假型",
    "触发器"
  ],
  "IK目标": [
    "左手",
    "右手",
    "左脚",
    "右脚"
  ],
  "关节运动": [
    "自由",
    "锁定",
    "受限"
  ],
  "旋转驱动模式": [
    "XY与Z",
    "球面插值"
  ],
  "循环模式": [
    "默认值",
    "一次",
    "重复",
    "乒乓",
    "钳制"
  ],
  "音频混合器更新模式": [
    "正常",
    "不缩放"
  ],
  "碰撞标志": [
    "无碰撞",
    "侧面",
    "上方",
    "下方"
  ],
  "细节层次淡化模式": [
    "无淡化",
    "交叉淡化",
    "速度树"
  ],
  "风模式": [
    "球",
    "定向"
  ],
  "环境光模式": [
    "天空盒",
    "三色",
    "纯色",
    "自定义"
  ],
  "路径状态": [
    "路径完整",
    "路径部分",
    "路径无效"
  ],
  "避障类型": [
    "无避障",
    "低质量",
    "中等质量",
    "高质量",
    "最高质量"
  ],
  "导航障碍形状": [
    "胶囊",
    "盒"
  ],
  "灯光类型": [
    "聚光",
    "方向",
    "点",
    "区域光"
  ],
  "灯光阴影": [
    "无阴影",
    "硬",
    "软"
  ],
  "阴影分辨率": [
    "从质量设置",
    "低",
    "中",
    "高",
    "很高"
  ],
  "灯光渲染模式": [
    "自动",
    "强制像素",
    "强制顶点"
  ],
  "刚体插值2D": [
    "不插值",
    "插值",
    "外推"
  ],
  "碰撞检测2D": [
    "离散",
    "连续"
  ],
  "胶囊方向2D": [
    "垂直",
    "水平"
  ],
  "复合几何类型": [
    "轮廓",
    "多边形"
  ],
  "复合生成类型": [
    "同步",
    "手动"
  ],
  "效应器力模式2D": [
    "恒定",
    "反线性",
    "反平方"
  ],
  "效应器选择2D": [
    "刚体",
    "碰撞体"
  ],
  "摩擦组合": [
    "平均",
    "最小",
    "乘",
    "最大"
  ],
  "格网布局": [
    "矩形",
    "六边形",
    "等距"
  ],
  "格网透视": [
    "XYZ",
    "XZY",
    "YXZ",
    "YZX",
    "ZXY",
    "ZYX"
  ],
  "瓦片方向": [
    "XY",
    "XYZ",
    "XZ",
    "YX",
    "YZ",
    "ZX",
    "ZY",
    "自定义"
  ],
  "瓦片渲染模式": [
    "区块",
    "单个"
  ],
  "索引格式": [
    "十六位",
    "三十二位"
  ],
  "渲染纹理格式": [
    "颜色",
    "高精度颜色",
    "深度",
    "阴影"
  ],
  "粒子模拟空间": [
    "本地",
    "世界",
    "自定义"
  ],
  "粒子缩放模式": [
    "层级",
    "局部",
    "形状"
  ],
  "粒子停止动作": [
    "不处理",
    "禁用",
    "销毁",
    "回调"
  ],
  "粒子剔除模式": [
    "自动",
    "暂停并追赶",
    "暂停",
    "始终模拟"
  ],
  "粒子形状": [
    "球",
    "锥",
    "盒",
    "圆"
  ],
  "物理模拟模式": [
    "固定更新",
    "更新",
    "脚本"
  ]
};
var UNITY_DELEGATES = {
  "点击事件": "() : 无",
  "浮点事件": "(浮点数) : 无",
  "真假事件": "(真假) : 无",
  "整数事件": "(整数) : 无",
  "文本事件": "(文本) : 无"
};
var UNITY_STRUCT_NAMES = ["向量3整数","颜色","关节体驱动","关节驱动","向量2","四元数","向量3","向量4","射线命中","射线命中2D"];
var UNITY_STRUCT_MEMBERS = {
  "向量3整数": [
    {
      "name": "x",
      "type": "整数"
    },
    {
      "name": "y",
      "type": "整数"
    },
    {
      "name": "z",
      "type": "整数"
    }
  ],
  "颜色": [
    {
      "name": "R",
      "type": "浮点数"
    },
    {
      "name": "G",
      "type": "浮点数"
    },
    {
      "name": "B",
      "type": "浮点数"
    },
    {
      "name": "A",
      "type": "浮点数"
    },
    {
      "name": "取R",
      "type": "浮点数",
      "params": "",
      "method": true
    },
    {
      "name": "取G",
      "type": "浮点数",
      "params": "",
      "method": true
    },
    {
      "name": "取B",
      "type": "浮点数",
      "params": "",
      "method": true
    },
    {
      "name": "取A",
      "type": "浮点数",
      "params": "",
      "method": true
    }
  ],
  "关节体驱动": [
    {
      "name": "刚度",
      "type": "浮点数"
    },
    {
      "name": "阻尼",
      "type": "浮点数"
    },
    {
      "name": "最大力",
      "type": "浮点数"
    },
    {
      "name": "目标",
      "type": "浮点数"
    },
    {
      "name": "下限",
      "type": "浮点数"
    },
    {
      "name": "上限",
      "type": "浮点数"
    }
  ],
  "关节驱动": [
    {
      "name": "弹簧",
      "type": "浮点数"
    },
    {
      "name": "阻尼",
      "type": "浮点数"
    },
    {
      "name": "最大力",
      "type": "浮点数"
    }
  ],
  "向量2": [
    {
      "name": "X",
      "type": "浮点数"
    },
    {
      "name": "Y",
      "type": "浮点数"
    },
    {
      "name": "取X",
      "type": "浮点数",
      "params": "",
      "method": true
    },
    {
      "name": "取Y",
      "type": "浮点数",
      "params": "",
      "method": true
    },
    {
      "name": "加向量",
      "type": "向量2",
      "params": "向量2 其他",
      "method": true
    },
    {
      "name": "减向量",
      "type": "向量2",
      "params": "向量2 其他",
      "method": true
    },
    {
      "name": "乘标量",
      "type": "向量2",
      "params": "浮点数 倍数",
      "method": true
    },
    {
      "name": "取长度",
      "type": "浮点数",
      "params": "",
      "method": true
    },
    {
      "name": "取平方长度",
      "type": "浮点数",
      "params": "",
      "method": true
    },
    {
      "name": "归一化",
      "type": "向量2",
      "params": "",
      "method": true
    },
    {
      "name": "插值",
      "type": "向量2",
      "params": "向量2 目标, 浮点数 比例",
      "method": true
    },
    {
      "name": "移动朝向",
      "type": "向量2",
      "params": "向量2 目标, 浮点数 最大距离",
      "method": true
    },
    {
      "name": "限制长度",
      "type": "向量2",
      "params": "浮点数 最大长度",
      "method": true
    },
    {
      "name": "取距离",
      "type": "浮点数",
      "params": "向量2 其他",
      "method": true
    },
    {
      "name": "取点积",
      "type": "浮点数",
      "params": "向量2 其他",
      "method": true
    },
    {
      "name": "投影",
      "type": "向量2",
      "params": "向量2 目标",
      "method": true
    },
    {
      "name": "反射",
      "type": "向量2",
      "params": "向量2 法线",
      "method": true
    },
    {
      "name": "缩放",
      "type": "向量2",
      "params": "向量2 比例",
      "method": true
    },
    {
      "name": "取向量角度",
      "type": "浮点数",
      "params": "向量2 其他",
      "method": true
    },
    {
      "name": "取分量最小",
      "type": "向量2",
      "params": "向量2 其他",
      "method": true
    },
    {
      "name": "取分量最大",
      "type": "向量2",
      "params": "向量2 其他",
      "method": true
    }
  ],
  "四元数": [
    {
      "name": "X",
      "type": "浮点数"
    },
    {
      "name": "Y",
      "type": "浮点数"
    },
    {
      "name": "Z",
      "type": "浮点数"
    },
    {
      "name": "W",
      "type": "浮点数"
    },
    {
      "name": "取X",
      "type": "浮点数",
      "params": "",
      "method": true
    },
    {
      "name": "取Y",
      "type": "浮点数",
      "params": "",
      "method": true
    },
    {
      "name": "取Z",
      "type": "浮点数",
      "params": "",
      "method": true
    },
    {
      "name": "取W",
      "type": "浮点数",
      "params": "",
      "method": true
    },
    {
      "name": "取欧拉角",
      "type": "向量3",
      "params": "",
      "method": true
    },
    {
      "name": "乘四元数",
      "type": "四元数",
      "params": "四元数 其他",
      "method": true
    },
    {
      "name": "插值",
      "type": "四元数",
      "params": "四元数 目标, 浮点数 比例",
      "method": true
    },
    {
      "name": "取逆",
      "type": "四元数",
      "params": "",
      "method": true
    },
    {
      "name": "取角度",
      "type": "浮点数",
      "params": "四元数 其他",
      "method": true
    },
    {
      "name": "旋转朝向",
      "type": "四元数",
      "params": "四元数 目标, 浮点数 最大角度",
      "method": true
    },
    {
      "name": "归一化",
      "type": "四元数",
      "params": "",
      "method": true
    },
    {
      "name": "取四元数前",
      "type": "向量3",
      "params": "",
      "method": true
    },
    {
      "name": "取四元数右",
      "type": "向量3",
      "params": "",
      "method": true
    },
    {
      "name": "取四元数上",
      "type": "向量3",
      "params": "",
      "method": true
    }
  ],
  "向量3": [
    {
      "name": "X",
      "type": "浮点数"
    },
    {
      "name": "Y",
      "type": "浮点数"
    },
    {
      "name": "Z",
      "type": "浮点数"
    },
    {
      "name": "取X",
      "type": "浮点数",
      "params": "",
      "method": true
    },
    {
      "name": "取Y",
      "type": "浮点数",
      "params": "",
      "method": true
    },
    {
      "name": "取Z",
      "type": "浮点数",
      "params": "",
      "method": true
    },
    {
      "name": "加向量",
      "type": "向量3",
      "params": "向量3 其他",
      "method": true
    },
    {
      "name": "减向量",
      "type": "向量3",
      "params": "向量3 其他",
      "method": true
    },
    {
      "name": "乘标量",
      "type": "向量3",
      "params": "浮点数 倍数",
      "method": true
    },
    {
      "name": "取长度",
      "type": "浮点数",
      "params": "",
      "method": true
    },
    {
      "name": "取平方长度",
      "type": "浮点数",
      "params": "",
      "method": true
    },
    {
      "name": "归一化",
      "type": "向量3",
      "params": "",
      "method": true
    },
    {
      "name": "投影",
      "type": "向量3",
      "params": "向量3 法线",
      "method": true
    },
    {
      "name": "反射",
      "type": "向量3",
      "params": "向量3 法线",
      "method": true
    },
    {
      "name": "缩放",
      "type": "向量3",
      "params": "向量3 其他",
      "method": true
    },
    {
      "name": "插值",
      "type": "向量3",
      "params": "向量3 目标, 浮点数 比例",
      "method": true
    },
    {
      "name": "移动朝向",
      "type": "向量3",
      "params": "向量3 目标, 浮点数 最大距离",
      "method": true
    },
    {
      "name": "限制长度",
      "type": "向量3",
      "params": "浮点数 最大长度",
      "method": true
    },
    {
      "name": "取距离",
      "type": "浮点数",
      "params": "向量3 其他",
      "method": true
    },
    {
      "name": "取点积",
      "type": "浮点数",
      "params": "向量3 其他",
      "method": true
    },
    {
      "name": "取叉积",
      "type": "向量3",
      "params": "向量3 其他",
      "method": true
    },
    {
      "name": "取向量角度",
      "type": "浮点数",
      "params": "向量3 其他",
      "method": true
    },
    {
      "name": "取分量最小",
      "type": "向量3",
      "params": "向量3 其他",
      "method": true
    },
    {
      "name": "取分量最大",
      "type": "向量3",
      "params": "向量3 其他",
      "method": true
    },
    {
      "name": "旋转向量朝向",
      "type": "向量3",
      "params": "向量3 目标, 浮点数 最大角度, 浮点数 最大幅度",
      "method": true
    }
  ],
  "向量4": [
    {
      "name": "X",
      "type": "浮点数"
    },
    {
      "name": "Y",
      "type": "浮点数"
    },
    {
      "name": "Z",
      "type": "浮点数"
    },
    {
      "name": "W",
      "type": "浮点数"
    },
    {
      "name": "取X",
      "type": "浮点数",
      "params": "",
      "method": true
    },
    {
      "name": "取Y",
      "type": "浮点数",
      "params": "",
      "method": true
    },
    {
      "name": "取Z",
      "type": "浮点数",
      "params": "",
      "method": true
    },
    {
      "name": "取W",
      "type": "浮点数",
      "params": "",
      "method": true
    },
    {
      "name": "加向量",
      "type": "向量4",
      "params": "向量4 其他",
      "method": true
    },
    {
      "name": "减向量",
      "type": "向量4",
      "params": "向量4 其他",
      "method": true
    },
    {
      "name": "乘标量",
      "type": "向量4",
      "params": "浮点数 倍数",
      "method": true
    },
    {
      "name": "取长度",
      "type": "浮点数",
      "params": "",
      "method": true
    },
    {
      "name": "归一化",
      "type": "向量4",
      "params": "",
      "method": true
    }
  ],
  "射线命中": [
    {
      "name": "取命中点",
      "type": "向量3",
      "params": "",
      "method": true
    },
    {
      "name": "取命中法线",
      "type": "向量3",
      "params": "",
      "method": true
    },
    {
      "name": "取命中距离",
      "type": "浮点数",
      "params": "",
      "method": true
    },
    {
      "name": "取命中对象",
      "type": "游戏对象",
      "params": "",
      "method": true
    },
    {
      "name": "取命中三角形",
      "type": "整数",
      "params": "",
      "method": true
    },
    {
      "name": "取纹理坐标",
      "type": "向量2",
      "params": "",
      "method": true
    },
    {
      "name": "取纹理坐标2",
      "type": "向量2",
      "params": "",
      "method": true
    },
    {
      "name": "取光照坐标",
      "type": "向量2",
      "params": "",
      "method": true
    },
    {
      "name": "取重心坐标",
      "type": "向量3",
      "params": "",
      "method": true
    },
    {
      "name": "取命中碰撞体",
      "type": "碰撞体",
      "params": "",
      "method": true
    },
    {
      "name": "取命中刚体",
      "type": "刚体",
      "params": "",
      "method": true
    },
    {
      "name": "取命中变换",
      "type": "变换",
      "params": "",
      "method": true
    }
  ],
  "射线命中2D": [
    {
      "name": "取命中2D点",
      "type": "向量2",
      "params": "",
      "method": true
    },
    {
      "name": "取命中2D法线",
      "type": "向量2",
      "params": "",
      "method": true
    },
    {
      "name": "取命中2D距离",
      "type": "浮点数",
      "params": "",
      "method": true
    },
    {
      "name": "取命中2D对象",
      "type": "游戏对象",
      "params": "",
      "method": true
    },
    {
      "name": "取命中2D碰撞体",
      "type": "碰撞体2D",
      "params": "",
      "method": true
    },
    {
      "name": "取命中2D比例",
      "type": "浮点数",
      "params": "",
      "method": true
    },
    {
      "name": "取命中2D刚体",
      "type": "刚体2D",
      "params": "",
      "method": true
    },
    {
      "name": "取命中2D变换",
      "type": "变换",
      "params": "",
      "method": true
    }
  ]
};
var UNITY_FUNCTIONS = [
  {
    "name": "新建动画曲线",
    "ret": "动画曲线",
    "params": ""
  },
  {
    "name": "轴角旋转",
    "ret": "四元数",
    "params": "向量3 轴, 浮点数 角度"
  },
  {
    "name": "从到旋转",
    "ret": "四元数",
    "params": "向量3 从, 向量3 到"
  },
  {
    "name": "欧拉旋转",
    "ret": "四元数",
    "params": "向量3 角度"
  },
  {
    "name": "旋转欧拉角",
    "ret": "向量3",
    "params": "四元数 值"
  },
  {
    "name": "旋转前",
    "ret": "向量3",
    "params": "四元数 值"
  },
  {
    "name": "旋转右",
    "ret": "向量3",
    "params": "四元数 值"
  },
  {
    "name": "旋转上",
    "ret": "向量3",
    "params": "四元数 值"
  },
  {
    "name": "找对象",
    "ret": "游戏对象",
    "params": "文本 名称"
  },
  {
    "name": "找对象标签",
    "ret": "游戏对象",
    "params": "文本 标签"
  },
  {
    "name": "找对象标签全部",
    "ret": "列表<游戏对象>",
    "params": "文本 标签"
  },
  {
    "name": "射线检测",
    "ret": "真假",
    "params": "向量3 起点, 向量3 方向, 浮点数 距离"
  },
  {
    "name": "球体投射",
    "ret": "真假",
    "params": "向量3 起点, 浮点数 半径, 向量3 方向, 浮点数 距离"
  },
  {
    "name": "球体投射全部",
    "ret": "列表<射线命中>",
    "params": "向量3 起点, 浮点数 半径, 向量3 方向, 浮点数 距离"
  },
  {
    "name": "盒体投射",
    "ret": "真假",
    "params": "向量3 中心, 向量3 半尺寸, 向量3 方向, 四元数 旋转, 浮点数 距离"
  },
  {
    "name": "盒体投射全部",
    "ret": "列表<射线命中>",
    "params": "向量3 中心, 向量3 半尺寸, 向量3 方向, 四元数 旋转, 浮点数 距离"
  },
  {
    "name": "胶囊投射",
    "ret": "真假",
    "params": "向量3 起点, 向量3 终点, 浮点数 半径, 向量3 方向, 浮点数 距离"
  },
  {
    "name": "胶囊投射全部",
    "ret": "列表<射线命中>",
    "params": "向量3 起点, 向量3 终点, 浮点数 半径, 向量3 方向, 浮点数 距离"
  },
  {
    "name": "球体投射遮罩",
    "ret": "真假",
    "params": "向量3 起点, 浮点数 半径, 向量3 方向, 浮点数 距离, 整数 遮罩"
  },
  {
    "name": "球体投射全部遮罩",
    "ret": "列表<射线命中>",
    "params": "向量3 起点, 浮点数 半径, 向量3 方向, 浮点数 距离, 整数 遮罩"
  },
  {
    "name": "盒体投射遮罩",
    "ret": "真假",
    "params": "向量3 中心, 向量3 半尺寸, 向量3 方向, 四元数 旋转, 浮点数 距离, 整数 遮罩"
  },
  {
    "name": "盒体投射全部遮罩",
    "ret": "列表<射线命中>",
    "params": "向量3 中心, 向量3 半尺寸, 向量3 方向, 四元数 旋转, 浮点数 距离, 整数 遮罩"
  },
  {
    "name": "胶囊投射遮罩",
    "ret": "真假",
    "params": "向量3 起点, 向量3 终点, 浮点数 半径, 向量3 方向, 浮点数 距离, 整数 遮罩"
  },
  {
    "name": "胶囊投射全部遮罩",
    "ret": "列表<射线命中>",
    "params": "向量3 起点, 向量3 终点, 浮点数 半径, 向量3 方向, 浮点数 距离, 整数 遮罩"
  },
  {
    "name": "线段检测",
    "ret": "真假",
    "params": "向量3 起点, 向量3 终点"
  },
  {
    "name": "射线命中点",
    "ret": "向量3",
    "params": "向量3 起点, 向量3 方向, 浮点数 距离"
  },
  {
    "name": "射线命中距离",
    "ret": "浮点数",
    "params": "向量3 起点, 向量3 方向, 浮点数 距离"
  },
  {
    "name": "射线命中法线",
    "ret": "向量3",
    "params": "向量3 起点, 向量3 方向, 浮点数 距离"
  },
  {
    "name": "射线命中对象",
    "ret": "游戏对象",
    "params": "向量3 起点, 向量3 方向, 浮点数 距离"
  },
  {
    "name": "射线检测全部",
    "ret": "列表<射线命中>",
    "params": "向量3 起点, 向量3 方向, 浮点数 距离"
  },
  {
    "name": "射线检测遮罩",
    "ret": "真假",
    "params": "向量3 起点, 向量3 方向, 浮点数 距离, 整数 遮罩"
  },
  {
    "name": "射线检测全部遮罩",
    "ret": "列表<射线命中>",
    "params": "向量3 起点, 向量3 方向, 浮点数 距离, 整数 遮罩"
  },
  {
    "name": "球体检测",
    "ret": "整数",
    "params": "向量3 中心, 浮点数 半径"
  },
  {
    "name": "重叠球",
    "ret": "列表<碰撞体>",
    "params": "向量3 中心, 浮点数 半径"
  },
  {
    "name": "重叠球遮罩",
    "ret": "列表<碰撞体>",
    "params": "向量3 中心, 浮点数 半径, 整数 遮罩"
  },
  {
    "name": "检测胶囊",
    "ret": "真假",
    "params": "向量3 起点, 向量3 终点, 浮点数 半径"
  },
  {
    "name": "重叠胶囊",
    "ret": "列表<碰撞体>",
    "params": "向量3 起点, 向量3 终点, 浮点数 半径"
  },
  {
    "name": "重叠胶囊遮罩",
    "ret": "列表<碰撞体>",
    "params": "向量3 起点, 向量3 终点, 浮点数 半径, 整数 遮罩"
  },
  {
    "name": "忽略碰撞",
    "ret": "无",
    "params": "碰撞体 甲, 碰撞体 乙"
  },
  {
    "name": "忽略层碰撞",
    "ret": "无",
    "params": "整数 层1, 整数 层2, 真假 忽略"
  },
  {
    "name": "取忽略层碰撞",
    "ret": "真假",
    "params": "整数 层1, 整数 层2"
  },
  {
    "name": "忽略碰撞2D",
    "ret": "无",
    "params": "碰撞体2D 甲, 碰撞体2D 乙"
  },
  {
    "name": "忽略层碰撞2D",
    "ret": "无",
    "params": "整数 层1, 整数 层2, 真假 忽略"
  },
  {
    "name": "取忽略层碰撞2D",
    "ret": "真假",
    "params": "整数 层1, 整数 层2"
  },
  {
    "name": "检测盒",
    "ret": "真假",
    "params": "向量3 中心, 向量3 半尺寸, 四元数 旋转"
  },
  {
    "name": "重叠盒",
    "ret": "列表<碰撞体>",
    "params": "向量3 中心, 向量3 半尺寸, 四元数 旋转"
  },
  {
    "name": "重叠盒遮罩",
    "ret": "列表<碰撞体>",
    "params": "向量3 中心, 向量3 半尺寸, 四元数 旋转, 整数 遮罩"
  },
  {
    "name": "射线检测2D",
    "ret": "真假",
    "params": "向量2 起点, 向量2 方向, 浮点数 距离"
  },
  {
    "name": "线段检测2D",
    "ret": "真假",
    "params": "向量2 起点, 向量2 终点"
  },
  {
    "name": "射线命中2D点",
    "ret": "向量2",
    "params": "向量2 起点, 向量2 方向, 浮点数 距离"
  },
  {
    "name": "射线命中2D距离",
    "ret": "浮点数",
    "params": "向量2 起点, 向量2 方向, 浮点数 距离"
  },
  {
    "name": "射线命中2D法线",
    "ret": "向量2",
    "params": "向量2 起点, 向量2 方向, 浮点数 距离"
  },
  {
    "name": "射线命中2D对象",
    "ret": "游戏对象",
    "params": "向量2 起点, 向量2 方向, 浮点数 距离"
  },
  {
    "name": "射线检测2D全部",
    "ret": "列表<射线命中2D>",
    "params": "向量2 起点, 向量2 方向, 浮点数 距离"
  },
  {
    "name": "射线检测2D遮罩",
    "ret": "真假",
    "params": "向量2 起点, 向量2 方向, 浮点数 距离, 整数 遮罩"
  },
  {
    "name": "射线检测2D全部遮罩",
    "ret": "列表<射线命中2D>",
    "params": "向量2 起点, 向量2 方向, 浮点数 距离, 整数 遮罩"
  },
  {
    "name": "盒体投射2D",
    "ret": "真假",
    "params": "向量2 起点, 向量2 尺寸, 浮点数 角度, 向量2 方向, 浮点数 距离"
  },
  {
    "name": "盒体投射2D全部",
    "ret": "列表<射线命中2D>",
    "params": "向量2 起点, 向量2 尺寸, 浮点数 角度, 向量2 方向, 浮点数 距离"
  },
  {
    "name": "盒体投射2D遮罩",
    "ret": "真假",
    "params": "向量2 起点, 向量2 尺寸, 浮点数 角度, 向量2 方向, 浮点数 距离, 整数 遮罩"
  },
  {
    "name": "盒体投射2D全部遮罩",
    "ret": "列表<射线命中2D>",
    "params": "向量2 起点, 向量2 尺寸, 浮点数 角度, 向量2 方向, 浮点数 距离, 整数 遮罩"
  },
  {
    "name": "胶囊投射2D",
    "ret": "真假",
    "params": "向量2 起点, 向量2 尺寸, 胶囊方向2D 方向, 浮点数 角度, 向量2 移动, 浮点数 距离"
  },
  {
    "name": "胶囊投射2D全部",
    "ret": "列表<射线命中2D>",
    "params": "向量2 起点, 向量2 尺寸, 胶囊方向2D 方向, 浮点数 角度, 向量2 移动, 浮点数 距离"
  },
  {
    "name": "胶囊投射2D遮罩",
    "ret": "真假",
    "params": "向量2 起点, 向量2 尺寸, 胶囊方向2D 方向, 浮点数 角度, 向量2 移动, 浮点数 距离, 整数 遮罩"
  },
  {
    "name": "胶囊投射2D全部遮罩",
    "ret": "列表<射线命中2D>",
    "params": "向量2 起点, 向量2 尺寸, 胶囊方向2D 方向, 浮点数 角度, 向量2 移动, 浮点数 距离, 整数 遮罩"
  },
  {
    "name": "重叠胶囊2D",
    "ret": "列表<碰撞体2D>",
    "params": "向量2 点, 向量2 尺寸, 胶囊方向2D 方向, 浮点数 角度"
  },
  {
    "name": "重叠胶囊2D遮罩",
    "ret": "列表<碰撞体2D>",
    "params": "向量2 点, 向量2 尺寸, 胶囊方向2D 方向, 浮点数 角度, 整数 遮罩"
  },
  {
    "name": "重叠圆2D",
    "ret": "列表<碰撞体2D>",
    "params": "向量2 中心, 浮点数 半径"
  },
  {
    "name": "重叠圆2D遮罩",
    "ret": "列表<碰撞体2D>",
    "params": "向量2 中心, 浮点数 半径, 整数 遮罩"
  },
  {
    "name": "重叠圆2D全部",
    "ret": "列表<碰撞体2D>",
    "params": "向量2 中心, 浮点数 半径"
  },
  {
    "name": "重叠圆2D全部遮罩",
    "ret": "列表<碰撞体2D>",
    "params": "向量2 中心, 浮点数 半径, 整数 遮罩"
  },
  {
    "name": "重叠盒2D全部",
    "ret": "列表<碰撞体2D>",
    "params": "向量2 中心, 向量2 半尺寸, 浮点数 角度"
  },
  {
    "name": "重叠盒2D全部遮罩",
    "ret": "列表<碰撞体2D>",
    "params": "向量2 中心, 向量2 半尺寸, 浮点数 角度, 整数 遮罩"
  },
  {
    "name": "重叠点2D全部",
    "ret": "列表<碰撞体2D>",
    "params": "向量2 点"
  },
  {
    "name": "重叠点2D全部遮罩",
    "ret": "列表<碰撞体2D>",
    "params": "向量2 点, 整数 遮罩"
  },
  {
    "name": "重叠盒2D",
    "ret": "列表<碰撞体2D>",
    "params": "向量2 中心, 向量2 半尺寸, 浮点数 角度"
  },
  {
    "name": "重叠盒2D遮罩",
    "ret": "列表<碰撞体2D>",
    "params": "向量2 中心, 向量2 半尺寸, 浮点数 角度, 整数 遮罩"
  },
  {
    "name": "重叠点2D",
    "ret": "碰撞体2D",
    "params": "向量2 点"
  },
  {
    "name": "重叠点2D遮罩",
    "ret": "碰撞体2D",
    "params": "向量2 点, 整数 遮罩"
  },
  {
    "name": "退出游戏",
    "ret": "无",
    "params": ""
  },
  {
    "name": "取时间缩放",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "设时间缩放",
    "ret": "无",
    "params": "浮点数 值"
  },
  {
    "name": "取固定帧间隔",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "设固定帧间隔",
    "ret": "无",
    "params": "浮点数 值"
  },
  {
    "name": "取平滑帧间隔",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "取关卡时间",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "取应用版本",
    "ret": "文本",
    "params": ""
  },
  {
    "name": "取应用标识",
    "ret": "文本",
    "params": ""
  },
  {
    "name": "取产品名",
    "ret": "文本",
    "params": ""
  },
  {
    "name": "取公司名",
    "ret": "文本",
    "params": ""
  },
  {
    "name": "取是否编辑器",
    "ret": "真假",
    "params": ""
  },
  {
    "name": "取运行平台",
    "ret": "运行时平台",
    "params": ""
  },
  {
    "name": "取是移动平台",
    "ret": "真假",
    "params": ""
  },
  {
    "name": "取应用聚焦",
    "ret": "真假",
    "params": ""
  },
  {
    "name": "取系统语言",
    "ret": "系统语言",
    "params": ""
  },
  {
    "name": "取流数据路径",
    "ret": "文本",
    "params": ""
  },
  {
    "name": "取临时缓存路径",
    "ret": "文本",
    "params": ""
  },
  {
    "name": "取应用数据路径",
    "ret": "文本",
    "params": ""
  },
  {
    "name": "取控制台日志路径",
    "ret": "文本",
    "params": ""
  },
  {
    "name": "取引擎版本",
    "ret": "文本",
    "params": ""
  },
  {
    "name": "取系统内存",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "取处理器数量",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "取显卡名称",
    "ret": "文本",
    "params": ""
  },
  {
    "name": "取显卡内存",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "取设备唯一标识",
    "ret": "文本",
    "params": ""
  },
  {
    "name": "持久化目录",
    "ret": "文本",
    "params": ""
  },
  {
    "name": "重载场景",
    "ret": "无",
    "params": ""
  },
  {
    "name": "鼠标按键",
    "ret": "真假",
    "params": "整数 按键"
  },
  {
    "name": "鼠标按下",
    "ret": "真假",
    "params": "整数 按键"
  },
  {
    "name": "鼠标松开",
    "ret": "真假",
    "params": "整数 按键"
  },
  {
    "name": "鼠标滚轮",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "取模拟鼠标触摸",
    "ret": "真假",
    "params": ""
  },
  {
    "name": "设模拟鼠标触摸",
    "ret": "无",
    "params": "真假 值"
  },
  {
    "name": "取多点触控",
    "ret": "真假",
    "params": ""
  },
  {
    "name": "设多点触控",
    "ret": "无",
    "params": "真假 值"
  },
  {
    "name": "触摸数量",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "触摸位置",
    "ret": "向量2",
    "params": "整数 下标"
  },
  {
    "name": "触摸移动",
    "ret": "向量2",
    "params": "整数 下标"
  },
  {
    "name": "触摸阶段",
    "ret": "触摸阶段",
    "params": "整数 下标"
  },
  {
    "name": "触摸压力",
    "ret": "浮点数",
    "params": "整数 下标"
  },
  {
    "name": "触摸半径",
    "ret": "浮点数",
    "params": "整数 下标"
  },
  {
    "name": "主相机",
    "ret": "相机",
    "params": ""
  },
  {
    "name": "实例化",
    "ret": "游戏对象",
    "params": "游戏对象 原型"
  },
  {
    "name": "实例化位置",
    "ret": "游戏对象",
    "params": "游戏对象 原型, 向量3 位置, 四元数 旋转"
  },
  {
    "name": "实例化父级",
    "ret": "游戏对象",
    "params": "游戏对象 原型, 向量3 位置, 四元数 旋转, 变换 父级"
  },
  {
    "name": "销毁延迟",
    "ret": "无",
    "params": "游戏对象 目标, 浮点数 秒"
  },
  {
    "name": "立即销毁",
    "ret": "无",
    "params": "游戏对象 目标"
  },
  {
    "name": "不销毁对象",
    "ret": "无",
    "params": "游戏对象 目标"
  },
  {
    "name": "看向旋转",
    "ret": "四元数",
    "params": "向量3 方向"
  },
  {
    "name": "插值旋转",
    "ret": "四元数",
    "params": "四元数 甲, 四元数 乙, 浮点数 比例"
  },
  {
    "name": "加载场景",
    "ret": "无",
    "params": "文本 名称"
  },
  {
    "name": "异步加载场景",
    "ret": "场景加载",
    "params": "文本 名称"
  },
  {
    "name": "当前场景名",
    "ret": "文本",
    "params": ""
  },
  {
    "name": "取场景索引",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "取场景路径",
    "ret": "文本",
    "params": ""
  },
  {
    "name": "取场景根对象",
    "ret": "列表<游戏对象>",
    "params": ""
  },
  {
    "name": "取场景数量",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "加载场景索引",
    "ret": "无",
    "params": "整数 索引"
  },
  {
    "name": "加载场景叠加",
    "ret": "无",
    "params": "文本 名称"
  },
  {
    "name": "加载场景索引叠加",
    "ret": "无",
    "params": "整数 索引"
  },
  {
    "name": "设活动场景",
    "ret": "真假",
    "params": "文本 名称"
  },
  {
    "name": "取场景名",
    "ret": "文本",
    "params": "整数 索引"
  },
  {
    "name": "取场景已加载",
    "ret": "真假",
    "params": "文本 名称"
  },
  {
    "name": "卸载场景",
    "ret": "场景加载",
    "params": "文本 名称"
  },
  {
    "name": "卸载场景索引",
    "ret": "场景加载",
    "params": "整数 索引"
  },
  {
    "name": "导航可采样",
    "ret": "真假",
    "params": "向量3 位置, 浮点数 最大距离"
  },
  {
    "name": "取导航采样点",
    "ret": "向量3",
    "params": "向量3 位置, 浮点数 最大距离"
  },
  {
    "name": "导航射线检测",
    "ret": "真假",
    "params": "向量3 源, 向量3 目标"
  },
  {
    "name": "取导航射线目标",
    "ret": "向量3",
    "params": "向量3 源, 向量3 目标"
  },
  {
    "name": "取导航网格三角数量",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "取偏好",
    "ret": "文本",
    "params": "文本 键, 文本 默认值"
  },
  {
    "name": "设偏好",
    "ret": "无",
    "params": "文本 键, 文本 值"
  },
  {
    "name": "删偏好",
    "ret": "无",
    "params": "文本 键"
  },
  {
    "name": "保存偏好",
    "ret": "无",
    "params": ""
  },
  {
    "name": "取偏好整数",
    "ret": "整数",
    "params": "文本 键, 整数 默认值"
  },
  {
    "name": "设偏好整数",
    "ret": "无",
    "params": "文本 键, 整数 值"
  },
  {
    "name": "取偏好浮点",
    "ret": "浮点数",
    "params": "文本 键, 浮点数 默认值"
  },
  {
    "name": "设偏好浮点",
    "ret": "无",
    "params": "文本 键, 浮点数 值"
  },
  {
    "name": "加载预制体",
    "ret": "游戏对象",
    "params": "文本 路径"
  },
  {
    "name": "加载音频",
    "ret": "音频片段",
    "params": "文本 路径"
  },
  {
    "name": "加载音频混合器",
    "ret": "音频混合器",
    "params": "文本 路径"
  },
  {
    "name": "加载字体",
    "ret": "字体",
    "params": "文本 路径"
  },
  {
    "name": "加载材质",
    "ret": "材质",
    "params": "文本 路径"
  },
  {
    "name": "新建材质属性块",
    "ret": "材质属性块",
    "params": ""
  },
  {
    "name": "新建渲染纹理",
    "ret": "渲染纹理",
    "params": "整数 宽, 整数 高, 整数 深度"
  },
  {
    "name": "新建渲染纹理格式",
    "ret": "渲染纹理",
    "params": "整数 宽, 整数 高, 整数 深度, 渲染纹理格式 格式"
  },
  {
    "name": "加载着色器",
    "ret": "着色器",
    "params": "文本 路径"
  },
  {
    "name": "加载资源包",
    "ret": "资源包",
    "params": "文本 路径"
  },
  {
    "name": "取资源包预制体",
    "ret": "游戏对象",
    "params": "资源包 包, 文本 名称"
  },
  {
    "name": "取资源包全部预制体",
    "ret": "列表<游戏对象>",
    "params": "资源包 包"
  },
  {
    "name": "加载精灵",
    "ret": "精灵",
    "params": "文本 路径"
  },
  {
    "name": "加载纹理",
    "ret": "纹理2D",
    "params": "文本 路径"
  },
  {
    "name": "加载视频",
    "ret": "视频片段",
    "params": "文本 路径"
  },
  {
    "name": "加载精灵图集",
    "ret": "精灵图集",
    "params": "文本 路径"
  },
  {
    "name": "播放音效",
    "ret": "无",
    "params": "音频片段 音频, 向量3 位置"
  },
  {
    "name": "取全局音量",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "设全局音量",
    "ret": "无",
    "params": "浮点数 值"
  },
  {
    "name": "取音频暂停",
    "ret": "真假",
    "params": ""
  },
  {
    "name": "设音频暂停",
    "ret": "无",
    "params": "真假 值"
  },
  {
    "name": "取着色器全局浮点",
    "ret": "浮点数",
    "params": "文本 名称"
  },
  {
    "name": "设着色器全局浮点",
    "ret": "无",
    "params": "文本 名称, 浮点数 值"
  },
  {
    "name": "取着色器全局整数",
    "ret": "整数",
    "params": "文本 名称"
  },
  {
    "name": "设着色器全局整数",
    "ret": "无",
    "params": "文本 名称, 整数 值"
  },
  {
    "name": "取着色器全局颜色",
    "ret": "颜色",
    "params": "文本 名称"
  },
  {
    "name": "设着色器全局颜色",
    "ret": "无",
    "params": "文本 名称, 颜色 值"
  },
  {
    "name": "取着色器全局向量",
    "ret": "向量4",
    "params": "文本 名称"
  },
  {
    "name": "设着色器全局向量",
    "ret": "无",
    "params": "文本 名称, 向量4 值"
  },
  {
    "name": "取着色器全局纹理",
    "ret": "纹理",
    "params": "文本 名称"
  },
  {
    "name": "设着色器全局纹理",
    "ret": "无",
    "params": "文本 名称, 纹理 值"
  },
  {
    "name": "启用着色器关键字",
    "ret": "无",
    "params": "文本 名称"
  },
  {
    "name": "禁用着色器关键字",
    "ret": "无",
    "params": "文本 名称"
  },
  {
    "name": "取着色器关键字启用",
    "ret": "真假",
    "params": "文本 名称"
  },
  {
    "name": "图形复制",
    "ret": "无",
    "params": "纹理 源, 渲染纹理 目标"
  },
  {
    "name": "图形复制材质",
    "ret": "无",
    "params": "纹理 源, 渲染纹理 目标, 材质 材质"
  },
  {
    "name": "取设备型号",
    "ret": "文本",
    "params": ""
  },
  {
    "name": "取操作系统",
    "ret": "文本",
    "params": ""
  },
  {
    "name": "取设备名称",
    "ret": "文本",
    "params": ""
  },
  {
    "name": "取设备类型",
    "ret": "设备类型",
    "params": ""
  },
  {
    "name": "取处理器类型",
    "ret": "文本",
    "params": ""
  },
  {
    "name": "取图形设备版本",
    "ret": "文本",
    "params": ""
  },
  {
    "name": "取电池电量",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "取电池状态",
    "ret": "电池状态",
    "params": ""
  },
  {
    "name": "取网络可达性",
    "ret": "网络可达性",
    "params": ""
  },
  {
    "name": "取支持实例化",
    "ret": "真假",
    "params": ""
  },
  {
    "name": "取支持计算着色器",
    "ret": "真假",
    "params": ""
  },
  {
    "name": "取运行中",
    "ret": "真假",
    "params": ""
  },
  {
    "name": "取总分配内存",
    "ret": "长整数",
    "params": ""
  },
  {
    "name": "取总保留内存",
    "ret": "长整数",
    "params": ""
  },
  {
    "name": "取未使用保留内存",
    "ret": "长整数",
    "params": ""
  },
  {
    "name": "取脚本内存",
    "ret": "长整数",
    "params": ""
  },
  {
    "name": "打开网址",
    "ret": "无",
    "params": "文本 地址"
  },
  {
    "name": "取质量等级",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "设质量等级",
    "ret": "无",
    "params": "整数 等级"
  },
  {
    "name": "取垂直同步",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "设垂直同步",
    "ret": "无",
    "params": "整数 次数"
  },
  {
    "name": "取阴影距离",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "设阴影距离",
    "ret": "无",
    "params": "浮点数 距离"
  },
  {
    "name": "取阴影级联",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "设阴影级联",
    "ret": "无",
    "params": "整数 数量"
  },
  {
    "name": "取抗锯齿",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "设抗锯齿",
    "ret": "无",
    "params": "整数 倍数"
  },
  {
    "name": "取各向异性过滤",
    "ret": "各向异性过滤",
    "params": ""
  },
  {
    "name": "设各向异性过滤",
    "ret": "无",
    "params": "各向异性过滤 模式"
  },
  {
    "name": "取像素灯光数量",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "设像素灯光数量",
    "ret": "无",
    "params": "整数 数量"
  },
  {
    "name": "取纹理LOD偏移",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "设纹理LOD偏移",
    "ret": "无",
    "params": "浮点数 偏移"
  },
  {
    "name": "取最大LOD等级",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "设最大LOD等级",
    "ret": "无",
    "params": "整数 等级"
  },
  {
    "name": "取纹理质量",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "设纹理质量",
    "ret": "无",
    "params": "整数 等级"
  },
  {
    "name": "取皮肤权重",
    "ret": "皮肤权重",
    "params": ""
  },
  {
    "name": "设皮肤权重",
    "ret": "无",
    "params": "皮肤权重 值"
  },
  {
    "name": "取最大排队帧",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "设最大排队帧",
    "ret": "无",
    "params": "整数 值"
  },
  {
    "name": "取异步上传时间片",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "设异步上传时间片",
    "ret": "无",
    "params": "整数 值"
  },
  {
    "name": "取异步上传缓冲大小",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "设异步上传缓冲大小",
    "ret": "无",
    "params": "整数 值"
  },
  {
    "name": "取广告牌面向相机",
    "ret": "真假",
    "params": ""
  },
  {
    "name": "设广告牌面向相机",
    "ret": "无",
    "params": "真假 值"
  },
  {
    "name": "取固定DPI缩放",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "设固定DPI缩放",
    "ret": "无",
    "params": "浮点数 值"
  },
  {
    "name": "取实时反射探针",
    "ret": "真假",
    "params": ""
  },
  {
    "name": "设实时反射探针",
    "ret": "无",
    "params": "真假 值"
  },
  {
    "name": "取环境光",
    "ret": "颜色",
    "params": ""
  },
  {
    "name": "设环境光",
    "ret": "无",
    "params": "颜色 值"
  },
  {
    "name": "取环境天空颜色",
    "ret": "颜色",
    "params": ""
  },
  {
    "name": "设环境天空颜色",
    "ret": "无",
    "params": "颜色 值"
  },
  {
    "name": "取环境赤道颜色",
    "ret": "颜色",
    "params": ""
  },
  {
    "name": "设环境赤道颜色",
    "ret": "无",
    "params": "颜色 值"
  },
  {
    "name": "取环境地面颜色",
    "ret": "颜色",
    "params": ""
  },
  {
    "name": "设环境地面颜色",
    "ret": "无",
    "params": "颜色 值"
  },
  {
    "name": "取环境太阳",
    "ret": "灯光",
    "params": ""
  },
  {
    "name": "设环境太阳",
    "ret": "无",
    "params": "灯光 值"
  },
  {
    "name": "取环境光强度",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "设环境光强度",
    "ret": "无",
    "params": "浮点数 值"
  },
  {
    "name": "取反射强度",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "设反射强度",
    "ret": "无",
    "params": "浮点数 值"
  },
  {
    "name": "取环境光模式",
    "ret": "环境光模式",
    "params": ""
  },
  {
    "name": "设环境光模式",
    "ret": "无",
    "params": "环境光模式 值"
  },
  {
    "name": "取环境天空盒",
    "ret": "天空盒",
    "params": ""
  },
  {
    "name": "设环境天空盒",
    "ret": "无",
    "params": "天空盒 值"
  },
  {
    "name": "取雾启用",
    "ret": "真假",
    "params": ""
  },
  {
    "name": "设雾启用",
    "ret": "无",
    "params": "真假 值"
  },
  {
    "name": "取雾颜色",
    "ret": "颜色",
    "params": ""
  },
  {
    "name": "设雾颜色",
    "ret": "无",
    "params": "颜色 值"
  },
  {
    "name": "取雾模式",
    "ret": "雾模式",
    "params": ""
  },
  {
    "name": "设雾模式",
    "ret": "无",
    "params": "雾模式 值"
  },
  {
    "name": "取雾密度",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "设雾密度",
    "ret": "无",
    "params": "浮点数 值"
  },
  {
    "name": "取雾起点",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "设雾起点",
    "ret": "无",
    "params": "浮点数 值"
  },
  {
    "name": "取雾终点",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "设雾终点",
    "ret": "无",
    "params": "浮点数 值"
  },
  {
    "name": "取后台运行",
    "ret": "真假",
    "params": ""
  },
  {
    "name": "设后台运行",
    "ret": "无",
    "params": "真假 开启"
  },
  {
    "name": "取最大帧间隔",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "设最大帧间隔",
    "ret": "无",
    "params": "浮点数 秒"
  },
  {
    "name": "帧间隔",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "帧计数",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "运行时间",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "取游戏时间",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "取未缩放时间",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "取未缩放帧间隔",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "取固定未缩放时间",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "取固定未缩放帧间隔",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "取帧率",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "取捕获帧率",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "设捕获帧率",
    "ret": "无",
    "params": "整数 值"
  },
  {
    "name": "截屏",
    "ret": "无",
    "params": "文本 路径"
  },
  {
    "name": "截屏超采样",
    "ret": "无",
    "params": "文本 路径, 整数 倍数"
  },
  {
    "name": "屏幕宽度",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "屏幕高度",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "取屏幕DPI",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "取显示器数量",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "取显示器宽度",
    "ret": "整数",
    "params": "整数 索引"
  },
  {
    "name": "取显示器高度",
    "ret": "整数",
    "params": "整数 索引"
  },
  {
    "name": "取显示器活动",
    "ret": "真假",
    "params": "整数 索引"
  },
  {
    "name": "取显示器渲染宽度",
    "ret": "整数",
    "params": "整数 索引"
  },
  {
    "name": "取显示器渲染高度",
    "ret": "整数",
    "params": "整数 索引"
  },
  {
    "name": "设显示器渲染分辨率",
    "ret": "无",
    "params": "整数 索引, 整数 宽, 整数 高"
  },
  {
    "name": "激活显示器",
    "ret": "无",
    "params": "整数 索引"
  },
  {
    "name": "取显示宽度",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "取显示高度",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "取全屏",
    "ret": "真假",
    "params": ""
  },
  {
    "name": "设全屏",
    "ret": "无",
    "params": "真假 值"
  },
  {
    "name": "取全屏模式",
    "ret": "全屏模式",
    "params": ""
  },
  {
    "name": "设全屏模式",
    "ret": "无",
    "params": "全屏模式 值"
  },
  {
    "name": "取屏幕亮度",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "设屏幕亮度",
    "ret": "无",
    "params": "浮点数 值"
  },
  {
    "name": "取安全区",
    "ret": "矩形",
    "params": ""
  },
  {
    "name": "取当前分辨率",
    "ret": "分辨率",
    "params": ""
  },
  {
    "name": "取支持分辨率",
    "ret": "列表<分辨率>",
    "params": ""
  },
  {
    "name": "取屏幕方向",
    "ret": "屏幕方向",
    "params": ""
  },
  {
    "name": "设屏幕方向",
    "ret": "无",
    "params": "屏幕方向 值"
  },
  {
    "name": "保持屏幕常亮",
    "ret": "无",
    "params": ""
  },
  {
    "name": "恢复屏幕睡眠",
    "ret": "无",
    "params": ""
  },
  {
    "name": "取屏幕休眠超时",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "设屏幕休眠超时",
    "ret": "无",
    "params": "整数 值"
  },
  {
    "name": "设分辨率",
    "ret": "无",
    "params": "整数 宽, 整数 高, 真假 全屏"
  },
  {
    "name": "固定时间",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "鼠标位置",
    "ret": "向量3",
    "params": ""
  },
  {
    "name": "轴",
    "ret": "浮点数",
    "params": "文本 名称"
  },
  {
    "name": "按键",
    "ret": "真假",
    "params": "文本 名称"
  },
  {
    "name": "按键按下",
    "ret": "真假",
    "params": "文本 名称"
  },
  {
    "name": "按键松开",
    "ret": "真假",
    "params": "文本 名称"
  },
  {
    "name": "输入按钮",
    "ret": "真假",
    "params": "文本 名称"
  },
  {
    "name": "输入按钮按下",
    "ret": "真假",
    "params": "文本 名称"
  },
  {
    "name": "输入按钮松开",
    "ret": "真假",
    "params": "文本 名称"
  },
  {
    "name": "隐藏鼠标",
    "ret": "无",
    "params": "真假 值"
  },
  {
    "name": "锁定鼠标",
    "ret": "无",
    "params": "真假 值"
  },
  {
    "name": "轴原始",
    "ret": "浮点数",
    "params": "文本 名称"
  },
  {
    "name": "任意键按下",
    "ret": "真假",
    "params": ""
  },
  {
    "name": "输入文本",
    "ret": "文本",
    "params": ""
  },
  {
    "name": "取鼠标可见",
    "ret": "真假",
    "params": ""
  },
  {
    "name": "设鼠标可见",
    "ret": "无",
    "params": "真假 值"
  },
  {
    "name": "取鼠标锁定",
    "ret": "真假",
    "params": ""
  },
  {
    "name": "设鼠标锁定",
    "ret": "无",
    "params": "真假 值"
  },
  {
    "name": "设鼠标光标",
    "ret": "无",
    "params": "纹理2D 图, 向量2 热点, 光标模式 模式"
  },
  {
    "name": "取鼠标锁定模式",
    "ret": "鼠标锁定模式",
    "params": ""
  },
  {
    "name": "设鼠标锁定模式",
    "ret": "无",
    "params": "鼠标锁定模式 值"
  },
  {
    "name": "取加速度",
    "ret": "向量3",
    "params": ""
  },
  {
    "name": "取陀螺仪启用",
    "ret": "真假",
    "params": ""
  },
  {
    "name": "设陀螺仪启用",
    "ret": "无",
    "params": "真假 值"
  },
  {
    "name": "取陀螺仪姿态",
    "ret": "四元数",
    "params": ""
  },
  {
    "name": "取目标帧率",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "设目标帧率",
    "ret": "无",
    "params": "整数 值"
  },
  {
    "name": "加载物理材质2D",
    "ret": "物理材质2D",
    "params": "文本 路径"
  },
  {
    "name": "取物理重力",
    "ret": "向量3",
    "params": ""
  },
  {
    "name": "设物理重力",
    "ret": "无",
    "params": "向量3 值"
  },
  {
    "name": "取物理2D重力",
    "ret": "向量2",
    "params": ""
  },
  {
    "name": "设物理2D重力",
    "ret": "无",
    "params": "向量2 值"
  },
  {
    "name": "取物理模拟模式",
    "ret": "物理模拟模式",
    "params": ""
  },
  {
    "name": "设物理模拟模式",
    "ret": "无",
    "params": "物理模拟模式 值"
  },
  {
    "name": "取物理2D模拟模式",
    "ret": "物理模拟模式",
    "params": ""
  },
  {
    "name": "设物理2D模拟模式",
    "ret": "无",
    "params": "物理模拟模式 值"
  },
  {
    "name": "取物理2D开始碰撞查询",
    "ret": "真假",
    "params": ""
  },
  {
    "name": "设物理2D开始碰撞查询",
    "ret": "无",
    "params": "真假 值"
  },
  {
    "name": "取物理2D速度迭代",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "设物理2D速度迭代",
    "ret": "无",
    "params": "整数 值"
  },
  {
    "name": "取物理2D位置迭代",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "设物理2D位置迭代",
    "ret": "无",
    "params": "整数 值"
  },
  {
    "name": "取物理默认接触偏移",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "设物理默认接触偏移",
    "ret": "无",
    "params": "浮点数 值"
  },
  {
    "name": "取物理反弹阈值",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "设物理反弹阈值",
    "ret": "无",
    "params": "浮点数 值"
  },
  {
    "name": "取物理休眠阈值",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "设物理休眠阈值",
    "ret": "无",
    "params": "浮点数 值"
  },
  {
    "name": "取物理默认求解器迭代",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "设物理默认求解器迭代",
    "ret": "无",
    "params": "整数 值"
  },
  {
    "name": "取物理默认求解器速度迭代",
    "ret": "整数",
    "params": ""
  },
  {
    "name": "设物理默认求解器速度迭代",
    "ret": "无",
    "params": "整数 值"
  },
  {
    "name": "取物理查询触发器",
    "ret": "真假",
    "params": ""
  },
  {
    "name": "设物理查询触发器",
    "ret": "无",
    "params": "真假 值"
  },
  {
    "name": "取物理查询背面",
    "ret": "真假",
    "params": ""
  },
  {
    "name": "设物理查询背面",
    "ret": "无",
    "params": "真假 值"
  },
  {
    "name": "取物理2D查询触发器",
    "ret": "真假",
    "params": ""
  },
  {
    "name": "设物理2D查询触发器",
    "ret": "无",
    "params": "真假 值"
  },
  {
    "name": "取物理2D默认接触偏移",
    "ret": "浮点数",
    "params": ""
  },
  {
    "name": "设物理2D默认接触偏移",
    "ret": "无",
    "params": "浮点数 值"
  },
  {
    "name": "同步物理变换",
    "ret": "无",
    "params": ""
  },
  {
    "name": "模拟物理",
    "ret": "无",
    "params": "浮点数 时间"
  },
  {
    "name": "绘制线",
    "ret": "无",
    "params": "向量3 起点, 向量3 终点, 颜色 颜色"
  },
  {
    "name": "绘制线时长",
    "ret": "无",
    "params": "向量3 起点, 向量3 终点, 颜色 颜色, 浮点数 时长"
  },
  {
    "name": "绘制射线",
    "ret": "无",
    "params": "向量3 起点, 向量3 方向, 颜色 颜色"
  },
  {
    "name": "绘制射线时长",
    "ret": "无",
    "params": "向量3 起点, 向量3 方向, 颜色 颜色, 浮点数 时长"
  },
  {
    "name": "打印警告",
    "ret": "无",
    "params": "任意 值"
  },
  {
    "name": "打印错误",
    "ret": "无",
    "params": "任意 值"
  },
  {
    "name": "打印异常",
    "ret": "无",
    "params": "异常 值"
  },
  {
    "name": "同步物理2D变换",
    "ret": "无",
    "params": ""
  },
  {
    "name": "取层遮罩",
    "ret": "整数",
    "params": "文本 层名"
  },
  {
    "name": "层名称",
    "ret": "文本",
    "params": "整数 层"
  },
  {
    "name": "层索引",
    "ret": "整数",
    "params": "文本 名称"
  },
  {
    "name": "自身游戏对象",
    "ret": "游戏对象",
    "params": ""
  },
  {
    "name": "取事件系统",
    "ret": "事件系统",
    "params": ""
  },
  {
    "name": "自身变换",
    "ret": "变换",
    "params": ""
  }
];
