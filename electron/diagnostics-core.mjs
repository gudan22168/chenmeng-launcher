export function redact(text,secrets=[]){
  let value=String(text||'')
  for(const secret of [...secrets].filter(s=>typeof s==='string'&&s.length>=3).sort((a,b)=>b.length-a.length))value=value.split(secret).join('[已隐藏]')
  return value
    .replace(/^.*(?:\[CHAT\]|Connecting to |Setting user:).*/gmi,'[聊天或账户/服务器信息已隐藏]')
    .replace(/(Authorization\s*:\s*)(?:Bearer\s+)?[^\r\n]+/gi,'$1[已隐藏]')
    .replace(/((?:--)?(?:access[_-]?token|refresh[_-]?token|client[_-]?token|api[_-]?key|password|secret|session(?:id)?)["']?\s*(?:[:=]\s*|\s+)["']?)[^\s"',;}\r\n]+/gi,'$1[已隐藏]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi,'Bearer [已隐藏]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g,'[KEY]')
    .replace(/https?:\/\/[^\s"'<>]+/gi,'[URL]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,'[EMAIL]')
    .replace(/((?:server(?: address)?|ip(?: address)?)\s*[:=]\s*)(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?/gi,'$1[IP]')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,'[UUID]')
    .replace(/\b[0-9a-f]{32}\b/gi,'[UUID]')
    .replace(/[A-Z]:[\\/]Users[\\/][^\\/\s"']+/gi,'[USER_HOME]')
    .replace(/\/(?:home|Users)\/[^/\s"']+/g,'[USER_HOME]')
}
export const rules=[
  {id:'java-version',pattern:/UnsupportedClassVersionError|class file version \d+|compiled by a more recent version|需要 Java \d+|Unsupported class file major version/i,title:'Java 版本不匹配',hint:'核对实例要求的 Java 主版本，在实例页重新选择 Java。若只有某个模组要求更高版本，先核对该模组的游戏版本。'},
  {id:'java-path',pattern:/ClassNotFoundException:\s*[A-Z]:[\\/].*javaw?\.exe|spawn .*java.*ENOENT|(?:未找到|无法找到).*Java|Invalid maximum heap size|Unrecognized VM option/i,title:'Java 路径或启动参数异常',hint:'在实例页重新选择可用的 Java，检查路径与启动参数。若日志把 java.exe 当作主类，请保留启动日志。'},
  {id:'native-memory',pattern:/Could not reserve enough space|Native memory allocation.*failed|insufficient memory|unable to create native thread|outofmemoryerror: (?:direct buffer|metaspace)/i,title:'系统或堆外内存不足',hint:'先关闭占用内存的程序，适当降低游戏最大内存，给系统和原生库预留空间。检查是否使用 64 位 Java。'},
  {id:'memory',pattern:/OutOfMemoryError|GC overhead limit exceeded/i,title:'Java 内存耗尽',hint:'若出现 Java heap space，先确认系统有剩余内存，再适量增加游戏最大内存。反复出现时检查近期新增的资源包和模组。'},
  {id:'duplicate',pattern:/DuplicateModsFoundException|Duplicate mod(?:s|\b)|Found duplicate mods|Mod ID: .+ from mod files:/i,title:'存在重复模组',hint:'查看重复的模组 ID 和 JAR 文件名。先备份，再停用多余版本，仅保留适配当前加载器的一份。'},
  {id:'dependency',pattern:/Missing (?:or unsupported )?(?:mandatory )?dependenc|requires\b.{0,300}(?:which is missing|which is not installed|but only|currently,|is not present|or above of|or later of)|incompatible mod(?:s found| set)|Mod resolution encountered|Mod ID:.*Requested by:.*Expected range:|Failure message:.*requires|^\s*(?:Mod )?[\w.-]+ requires [\w.-]+ \d/i,title:'模组前置缺失或版本不兼容',hint:'按报错给出的模组 ID、版本范围和当前加载器安装前置，或换用兼容的模组版本。'},
  {id:'wrong-side',pattern:/Attempted to load class .* for invalid dist|Cannot load class .* in environment type|only (?:runs|works) on (?:a )?dedicated server/i,title:'客户端与服务端模组不匹配',hint:'检查错误里的类名和相关模组。客户端应使用匹配的客户端或通用版本，在副本中停用仅服务端可用的模组。'},
  {id:'config',pattern:/Failed (?:to load|loading|to parse) config(?:uration)?\b|ConfigLoadingException|nightconfig.*ParsingException|MalformedJsonException|JsonSyntaxException|TOML parsing error/i,title:'配置或数据文件解析失败',hint:'根据文件路径和行号检查格式。先备份对应文件，在副本中恢复整合包原配置或让单个模组重新生成配置。'},
  {id:'archive',pattern:/ZipException|zip END header not found|Invalid CEN header|invalid LOC header|invalid (?:jar|zip)|ADM-ZIP|corrupt jarfile|(?:RAR|压缩包).*损坏|manifest\.json 无法解析/i,title:'压缩包、JAR 或清单无法读取',hint:'核对日志中具体的文件名，重新下载对应版本并检查文件大小。保留原有配置和存档。'},
  {id:'graphics',pattern:/GLFW error (?:65542|65543|65545)|does not support OpenGL|Failed to create.*GL.*context|Pixel format not accelerated|nvoglv64\.dll|atio6axx\.dll|ig[49]icd64\.dll/i,title:'显卡驱动或 OpenGL 异常',hint:'核对实际使用的显卡与驱动。先停用光影并切换独显复测，再检查显卡厂商驱动和远程桌面环境。'},
  {id:'mixin',pattern:/MixinApplyError|MixinTransformerError|InvalidMixinException|InjectionError|Critical injection failure|Mixin .* (?:failed|FAILED during)|Mixin apply for mod .* failed/i,title:'模组注入失败',hint:'查看出错的 mixin 配置、目标类和模组 ID。核对对应模组及其依赖的版本，在实例副本中逐项停用复测。'},
  {id:'native-crash',pattern:/A fatal error has been detected|EXCEPTION_ACCESS_VIOLATION|SIGSEGV|Problematic frame:/i,title:'Java 或本地库崩溃',hint:'查看 hs_err 中 Problematic frame 后的库名，结合 Java 版本和显卡驱动排查。'},
  {id:'missing-class',pattern:/NoClassDefFoundError|ClassNotFoundException|NoSuchMethodError|NoSuchFieldError|AbstractMethodError|IncompatibleClassChangeError/i,title:'类库缺失或二进制版本不兼容',hint:'先核对异常里的类或方法属于哪个模组，确认前置、模组和加载器版本配套，再检查游戏文件。'},
  {id:'disk',pattern:/No space left on device|\bENOSPC\b|磁盘空间不足|AccessDeniedException|Permission denied|\b(?:EACCES|EPERM|EBUSY)\b|另一个程序正在使用/i,title:'磁盘空间、文件占用或权限异常',hint:'检查游戏盘和临时目录剩余空间，关闭占用文件的进程，确认当前用户对目标文件夹有写权限。'},
  {id:'integrity',pattern:/checksum mismatch|size mismatch|(?:哈希|大小|长度|散列|SHA-?1).*校验失败|文件长度不一致/i,title:'文件校验失败',hint:'检查错误中的文件名和下载来源。重新下载相同版本，保留校验以免损坏的文件进入实例。'},
  {id:'access',pattern:/HTTP (?:401|403|451)\b/i,title:'下载或接口访问受限',hint:'确认服务授权或文件分发权限。若列出了手动下载项，请在作者页面下载指定文件后选择文件并重试。'},
  {id:'rate',pattern:/HTTP 429\b|Too Many Requests/i,title:'服务请求过于频繁',hint:'暂停一段时间，降低下载并发后重试。'},
  {id:'unavailable',pattern:/HTTP 404\b|CurseForge 没有返回指定版本/i,title:'找不到指定文件或版本',hint:'核对项目 ID、文件 ID 和发布状态。镜像可能暂未同步，稍后重试，避免随意替换为最新版。'},
  {id:'download',pattern:/SocketTimeoutException|UnknownHostException|ConnectException|ETIMEDOUT|net::ERR_|ENOTFOUND|ECONNRESET|fetch failed|timed out|连接超时|请求超时|网络访问被拒绝|HTTP 5\d\d|SSLHandshakeException|PKIX path building failed/i,title:'网络、证书或下载源异常',hint:'检查网络、代理、系统时间和服务状态，稍后重试。游戏本体和加载器可在设置中切换下载源。'},
  {id:'curseforge',pattern:/CurseForge (?:清单|加载器|文件路径|项目与文件|暂不支持|返回了未知|文件缺少)|不支持此 CurseForge/i,title:'CurseForge 清单校验未通过',hint:'请使用作者导出的原始客户端整合包，核对清单版本、主加载器和文件 ID，避免混装多个版本。'}
]
function dependencyHint(lines){
  const descriptions=new Set()
  for(const line of lines){
    const forge=line.match(/Mod ID:\s*['"]?([\w.-]+)['"]?,\s*Requested by:\s*['"]?([\w.-]+)['"]?,\s*Expected range:\s*['"]?(.+?)['"]?,\s*Actual version:\s*['"]?([^'"]+)/i)
    const fabric=line.match(/Mod ['"]([^'"]+)['"] \(([\w.-]+)\).*? requires (.+?) of (?:mod )?['"]?([^'",(]+)['"]?(?: \(([\w.-]+)\))?, (?:which is missing|but only)/i)
    if(forge)descriptions.add(forge[2]+' 需要 '+forge[1]+' '+forge[3]+'，当前'+(/missing/i.test(forge[4])?'未安装':'版本为 '+forge[4]))
    else if(fabric)descriptions.add(fabric[2]+' 需要 '+(fabric[5]||fabric[4])+'（'+fabric[3]+'）')
    if(descriptions.size===4)break
  }
  return [...descriptions].join('。')
}
function exceptionDetails(lines){
  const errors=[],suspects=[]
  let section=false
  for(const [i,line] of lines.entries()){
    if(/^\s*Suspected Mods?:/i.test(line))section=true
    if(section){
      if(/^\s*(?:Stacktrace:|-- )/.test(line))section=false
      const mod=line.match(/^\s*(.{1,100}) \(([\w.-]+)\), Version:\s*(\S+)/i)
      if(mod && suspects.length<4 && !suspects.includes(mod[2]+' '+mod[3]))suspects.push(mod[2]+' '+mod[3])
    }
    if(/^\s*(?:Caused by:|(?:Exception in thread ".+?" )?(?:[\w$]+\.)+[\w$]+(?:Exception|Error)\b)/.test(line))errors.push(i)
  }
  const cause=errors.filter(i=>lines[i].includes('Caused by:')).at(-1)??(lines.some(l=>l.startsWith('Description:'))?errors[0]:errors.at(-1))
  if(cause===undefined)return
  const frames=lines.slice(cause+1,cause+32).filter(line=>/^\s*at /.test(line))
  const frame=frames.find(l=>/\.jar(?:%23|[!:#\]])/.test(l) && !/minecraft@|minecraft\.client|java\.base|\/forge@|mixin\.|modlauncher|~\[client-|~\[forge-/i.test(l))||frames[0]
  const evidence=[lines.find(l=>l.startsWith('Description:')),lines[cause],frame].filter(Boolean).map(line=>line.trim().slice(0,400))
  const jar=frame?.match(/(?:~?\[|\/)([^\[/\\]+?\.jar)(?:%23|[!:#\]])/i)?.[1]
  let file=jar
  try{if(jar)file=decodeURIComponent(jar)}catch{}
  let hint=suspects.length?'报告列出的关联模组有 '+suspects.join('、')+'。':''
  if(file)hint+='异常栈涉及 '+file+'。'
  hint+=suspects.length||file?'先在实例副本中核对相关模组的版本和依赖，再逐项停用复测。仅凭调用栈无法确定责任模组。':'从最底层异常及其后的调用位置开始排查，保留复现步骤和崩溃报告。'
  return {id:'exception',title:lines[cause].includes('Caused by:')?'异常链的底层原因':'异常与调用位置',hint,evidence}
}

export function diagnose(text){
  const lines=String(text||'').split(/\r?\n/).map(l=>l.slice(0,3000)).filter(l=>l.trim()&&!/\b(?:WARN|DEBUG|TRACE)\b.*(?:Error loading class|ClassNotFoundException|could not be read|@Mixin target)/i.test(l))
  const results=[]
  for(const {pattern,...rule} of rules){
    const matches=lines.filter(l=>pattern.test(l))
    if(!matches.length)continue
    if(rule.id==='memory'&&results.some(r=>r.id==='native-memory')&&!matches.some(l=>/heap space|GC overhead/i.test(l)))continue
    if(rule.id==='dependency'){
      const hint=dependencyHint(matches)
      if(hint)rule.hint=hint+'。'+rule.hint
    }
    if(rule.id==='java-version'){
      const numbers=matches.join(' ').matchAll(/class file (?:major )?versions? (?:up to )?(\d+)(?:\.0)?/gi)
      const versions=[...new Set([...numbers].map(m=>Number(m[1])-44).filter(n=>n>=8&&n<100))]
      if(versions.length)rule.hint='类文件对应 Java '+versions[0]+(versions[1]?'，当前运行时最高支持 Java '+versions[1]:'')+'。'+rule.hint
    }
    const evidence=[...new Set(matches.map(l=>l.trim().slice(0,400)))].slice(0,3)
    if(rule.id==='native-crash'){
      const at=lines.findIndex(l=>/Problematic frame:/i.test(l))
      if(at>=0&&lines[at+1])evidence.unshift(lines[at+1].slice(0,400))
    }
    results.push({...rule,evidence})
  }
  const detail=exceptionDetails(lines)
  if(detail)results.push(detail)
  return results
}
export function compactLog(text,maxChars=18000){
  const lines=String(text).split(/\r?\n/),chosen=new Set()
  // Preserve the start, crash context and end; repeated progress/chat lines are not useful.
  for(let i=0;i<Math.min(18,lines.length);i++)chosen.add(i)
  for(let i=Math.max(0,lines.length-55);i<lines.length;i++)chosen.add(i)
  for(let i=0;i<lines.length;i++)if(/ERROR|FATAL|Exception|Caused by:|requires|missing|incompatible|Problematic frame|JRE version|Java VM|OutOfMemory|Mixin.*fail/i.test(lines[i])){
    for(let n=Math.max(0,i-3);n<Math.min(lines.length,i+12);n++)chosen.add(n)
  }
  const counts=new Map(),out=[]
  for(const i of [...chosen].sort((a,b)=>a-b)){
    const line=lines[i]
    if(/\[CHAT\]|聊天或账户\/服务器信息已隐藏/.test(line))continue
    const key=line.replace(/^\[[^\]]+\]\s*/,'')
    const count=(counts.get(key)||0)+1;counts.set(key,count)
    if(count<=2)out.push((i+1)+': '+line.slice(0,1200))
  }
  let result=out.join('\n')
  if(result.length>maxChars)result=result.slice(0,Math.floor(maxChars*.65))+'\n[中间内容因长度限制省略]\n'+result.slice(-Math.floor(maxChars*.35))
  return result
}
