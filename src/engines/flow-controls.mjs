// Match whole accessible names only. The same patterns are embedded in JXA
// and used by the Windows tree adapter. A chat never accepts a user prompt.
export const controls = {
  trigger: /^(Settings trigger|Activador de ajustes|生成设置|生成設定|设置触发器|設定觸發器|設定觸發條件)$/i,
  start: /^(Start generation|Iniciar generación|开始生成|開始生成)$/i,
  prompt: /^(What do you want to create\?|¿Qué hacemos ahora\?|¿Qué quieres crear\?|[你您](?:想|希望)(?:创作什么|創作什麼)[？?])$/i,
  agent: /^(?:Flow (?:Agent|智能体|智慧代理|智能體)|Agente de Flow)$/i,
  one: /^[×x]\s*1$/i,
  details: /^(Account details|Información de la cuenta|Detalles de la cuenta|账号详情|帳號詳細資料|帳戶詳細資料)$/i,
  account: /^(Account settings|Configuración de la cuenta|Ajustes de la cuenta|账号设置|帳戶設定|帳號設定)$/i,
  close: /^(Close account panel|Cerrar (?:el )?panel de la cuenta|关闭账号面板|關閉帳號面板|關閉帳戶面板|選擇帳戶面板)$/i,
  switch: /^(Switch account|Cambiar de cuenta|切换账号|切換帳號|切換帳戶)$/i,
  family: /^(Select model family|Seleccionar familia de modelos|Seleccionar modelo|选择模型系列|选择模型|選擇模型系列|選擇模型|選取模型系列)$/i,
  download: /^(Download|Descargar|下载|下載)$/i,
  original: /^(?:(?:\d{3,4}p|[1248]K)\s*)?(?:Original size|Tamaño original|原始尺寸|原始大小|原始分辨率|原始解析度)(?:\s*[（(](?:\d{3,4}p|[1248]K)[)）])?$/i,
  newProject: /^(New project|Nuevo proyecto|新建项目|创建项目|新项目|新建專案|建立專案|新專案)$/i,
  welcome: /^(Get started|Empezar|Comenzar|开始使用|開始使用)$/i,
  queued: /^(?:Queued|In queue|En cola|排队中|正在排队|已排队|排隊中|正在排隊|已排隊|傳送中)$/i,
  movie: /^(Generated video|Vídeo generado|Video generado|生成的视频|生成的影片|產生的影片)$/,
  videoTile: /^(Generated video thumbnail|Miniatura del vídeo generado|Miniatura del video generado|生成的视频缩略图|生成的影片縮圖|產生的影片縮圖)$/,
  imageTile: /^(Tile displaying a user's image|Mosaico que muestra una imagen del usuario|显示用户图片的图块|顯示使用者圖片的圖塊)$/,
  aspect: /^(Aspect ratio|Relación de aspecto|宽高比|画幅|長寬比|寬高比|畫幅|顯示比例)[：:]/i,
  modes: /^(Image|Video|Imagen|Vídeo|图片|图像|视频|圖片|圖像|影片)$/i,
  videoName: /(?:video|vídeo|视频|影片)(?:内容|內容)?$/,
  balance: /^(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(?:[个個點]\s*)?(?:Google Flow\s*(?:credits?|点数|點數|积分|積分|點)|(?:créditos?|puntos?)\s+de\s+Google Flow)$/i,
  imageMode: /^(Image|Imagen|图片|图像|圖片|圖像)$/i,
  videoMode: /^(Video|Vídeo|视频|影片)$/i,

  siteError: /^(?:Something went wrong\. Please try again\.|出了点问题，请重试。|出错了，请重试。|发生错误，请重试。|發生錯誤，請再試一次。)$/i,
  retry: /^(?:Try again|重试|重試|再试一次|再試一次)$/i,
  chat: /^(?:Describe your goal, @ to add media, \/ for direct prompting|請說明目標[，,]\s*輸入\s*@\s*可新增媒體[，,]\s*輸入\s*\/\s*可直接輸入提示詞|描述(?:你|您)?的?目标[，,]\s*(?:输入|使用)?\s*@\s*添加(?:媒体|素材)[，,]\s*(?:输入|使用)?\s*\/\s*(?:以)?直接(?:输入提示词|撰写提示词|提示|生成|输入提示))$/,
  chatSettings: /^(?:Agent settings, (?:Standard|Deep thinking)|Configuración del agente,\s*(?:Estándar|Pensamiento profundo)|(?:智慧代理設定|智能體設定)(?:[，,：:]\s*(?:標準|深入思考|深度思考|深度思維))?|(?:智能体|Agent|代理)设置[，,：:]\s*(?:标准|標準|深入思考|深度思考|深度思维|深度思維))$/,
  agentSettings: /^(?:Agent settings|Configuración del agente|(?:智能体|Agent|代理)设置|智慧代理設定|智能體設定)(?:[，,：:]\s*(?:Standard|Deep thinking|Estándar|Pensamiento profundo|标准|標準|深入思考|深度思考|深度思维|深度思維))?$/i,
  direct: /^(?:Describe the (image|video)|Describe (?:la )?(imagen|el vídeo|el video)|请描述(?:图片|视频)内容|(?:描述|請說明)(?:你|您)?(?:想要生成的|想生成的|要生成的)?(图片|图像|视频|圖片|圖像|影片))$/,
  remove: /^(?:Remove command|Eliminar comando|Quitar comando|移除命令|移除指令|删除命令|删除指令|刪除命令|刪除指令)$/,
  clear: /^(?:Clear prompt|Borrar petición|Limpiar petición|清空提示词|清除提示词|清除提示|清空提示詞|清除提示詞)$/,
  chats: /^(?:Chats|聊天|对话|對話)$/,
  media: /^(?:All media|Todo el contenido multimedia|所有媒体|全部媒体|所有媒體|全部媒體|所有素材|全部素材)$/,
  commands: /^(?:Commands|Comandos|命令|指令)$/,
  image: /^\/image (?:Generate an image directly|直接生成图片|直接生成图像|直接生成一张图片|直接生成一张图像|直接生成圖片|直接生成圖像|直接生成一張圖片|直接生成一張圖像)$/,
  video: /^\/video (?:Generate a video directly|直接生成视频|直接生成一段视频|直接生成影片|直接生成一段影片)$/,
};

// Names are selectable only if the exact enabled option occurs once in the
// current mode's family menu. These are never passed to the API provider.
export const flowModels = {
  image:["Nano Banana 3","Nano Banana 2","Nano Banana Pro","Nano Banana","Imagen 4"],
  video:["Omni 1.2 Flash","Omni 1.2","Veo 3.1","Veo 3.1 Fast","Veo 3.1 Quality","Veo 3.1 - Fast","Veo 3.1 - Quality","Veo 3.1 Lite"],
};
