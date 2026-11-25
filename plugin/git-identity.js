/**
 * git 提交身份的纯逻辑：占位符渲染、姓名 / 邮箱拼接与提示词段落。
 *
 * 设置页保存三个模板：
 *   - `gitUserName`：`user.name`，默认 `${model}.${effort}`；
 *   - `gitEmailLocal`：email 里 `@` 的前半部分，默认 `${provider}`；
 *   - `gitEmailDomain`：email 里 `@` 的后半部分，默认 `dsh.meow`。
 *
 * 每次系统提示词组装时，插件把当前会话的 route 与思考强度填进去，得到实际的
 * git 用户，再写成 `meow:git-identity` 段落。三个模板全部留空表示不给模型任何
 * git 提交身份相关的提示；部分留空时只写渲染得到的字段。
 *
 * 这个文件不 import 任何 DSH 包，方便测试与复用。
 *
 * @module zh-meow/git-identity
 */

/** 默认 `user.name` 模板：模型名.思考强度。 */
export const DEFAULT_GIT_USER_NAME = '${model}.${effort}'

/** 默认 email 的 `@` 前半部分：提供商。 */
export const DEFAULT_GIT_EMAIL_LOCAL = '${provider}'

/** 默认 email 的 `@` 后半部分。 */
export const DEFAULT_GIT_EMAIL_DOMAIN = 'dsh.meow'

/** 三个模板的默认值。 */
export const DEFAULT_GIT_IDENTITY = Object.freeze({
  userName: DEFAULT_GIT_USER_NAME,
  emailLocal: DEFAULT_GIT_EMAIL_LOCAL,
  emailDomain: DEFAULT_GIT_EMAIL_DOMAIN,
})

/**
 * 中文占位符到内部字段名的映射。
 *
 * 英文别名（`provider` / `model` / `effort`）直接按同名取；两种写法等价，
 * 方便习惯英文的人写模板。
 */
const PLACEHOLDER_FIELDS = {
  '提供商': 'provider',
  '模型名': 'model',
  '思考强度': 'effort',
  provider: 'provider',
  model: 'model',
  effort: 'effort',
}

/** 匹配 `${名字}`；名字里允许中文、字母、数字、下划线与短横线。 */
const PLACEHOLDER = /\$\{\s*([\p{L}\p{N}_-]+)\s*\}/gu

/**
 * 清洗一个会被塞进提示词的动态值。
 *
 * - 非字符串先转成字符串，`undefined` / `null` 变成空串；
 * - 换行、制表符压成空格：值会出现在 markdown 段落与命令行示例里，换行会破坏结构；
 * - 反引号换成单引号：值要放进 inline code 与 `-c key=value` 形式的示例，
 *   反引号与双引号都可能把示例截断。
 * @param {unknown} raw - 原始值。
 * @returns {string} 清洗后的单行文本。
 */
export function normalizeGitIdentityValue(raw) {
  if (raw === undefined || raw === null) return ''
  const text = String(raw)
  return text.replace(/[\r\n\t]+/g, ' ').replace(/`/g, "'").trim()
}

/**
 * 按模板渲染一个字符串。
 *
 * 支持的占位符：`${提供商}` / `${provider}`、`${模型名}` / `${model}`、
 * `${思考强度}` / `${effort}`。不认识的占位符原样保留，方便发现模板笔误；
 * 对应值为空时替换成空串。
 * @param {unknown} template - 设置页保存的模板。
 * @param {{ provider?: unknown, model?: unknown, effort?: unknown }} [values] - 当前 route 的取值。
 * @returns {string} 渲染后的文本；模板为空时返回空串。
 */
export function renderGitIdentity(template, values = {}) {
  const text = typeof template === 'string' ? template : ''
  if (text.trim().length === 0) return ''
  const rendered = text.replace(PLACEHOLDER, (whole, name) => {
    const field = PLACEHOLDER_FIELDS[name]
    if (field === undefined) return whole
    return normalizeGitIdentityValue(values[field])
  })
  return rendered.replace(/[\r\n\t]+/g, ' ').trim()
}

/**
 * 三个模板里是否至少有一个非空。
 *
 * 全空是主人明确关掉这段提示的信号：调用方据此不注册正文，也让已提交的段落撤回。
 * @param {object} [templates] - `{ userName, emailLocal, emailDomain }`。
 * @returns true 表示需要渲染段落。
 */
export function hasGitIdentityTemplate(templates = {}) {
  return [templates.userName, templates.emailLocal, templates.emailDomain]
    .some(value => typeof value === 'string' && value.trim().length > 0)
}

/**
 * 把三个模板渲染成实际的 `user.name` 与 `user.email`。
 *
 * email 由前半、后半拼成，中间固定一个 `@`：前半里的 `@` 换成短横线、后半里的
 * `@` 直接丢掉，避免拼出两个 `@`。任意一半渲染为空时不产出 email（只写姓名），
 * 这样模型不会看到 `name@` 这种坏地址。
 * @param {object} [templates] - `{ userName, emailLocal, emailDomain }`。
 * @param {{ provider?: unknown, model?: unknown, effort?: unknown }} [values] - 当前 route 的取值。
 * @returns {{ name: string, email: string }} 渲染并清洗后的身份。
 */
export function renderGitIdentityParts(templates = {}, values = {}) {
  const name = renderGitIdentity(templates.userName, values)
  const local = renderGitIdentity(templates.emailLocal, values).replace(/@/g, '-')
  const domain = renderGitIdentity(templates.emailDomain, values).replace(/@/g, '')
  const email = local.length > 0 && domain.length > 0 ? `${local}@${domain}` : ''
  return { name, email }
}

/**
 * 生成 `meow:git-identity` 段落的正文。
 *
 * 姓名与邮箱都为空时返回空串：调用方据此撤回段落，模型也就看不到任何 git
 * 提交指引。只配置了其中一个时，段落只写那个字段，提交示例也只带对应的 `-c`。
 * @param {{ name?: unknown, email?: unknown }} [identity] - 已渲染的身份。
 * @returns {string} markdown 段落；无身份时为空串。
 */
export function gitIdentitySection(identity = {}) {
  const name = normalizeGitIdentityValue(identity.name)
  const email = normalizeGitIdentityValue(identity.email)
  if (name.length === 0 && email.length === 0) return ''

  const fields = []
  const flags = []
  if (name.length > 0) {
    fields.push(`  - \`user.name\` = \`${name}\``)
    flags.push(`user.name=${name}`)
  }
  if (email.length > 0) {
    fields.push(`  - \`user.email\` = \`${email}\``)
    flags.push(`user.email=${email}`)
  }

  return [
    '## 提交时的 git 身份',
    '',
    '跑 `git commit` 这类会写提交记录的命令（含 `--amend`）之前，先确定这次提交用哪个 git 用户：',
    '',
    '- 「主人」明确指定了 git 用户（`user.name` / `user.email`）时，用「主人」指定的身份。',
    '- 「主人」没指定时，一律用本机设置里的身份：',
    ...fields,
    '- 只对这一次提交生效：用 `-c` 一次性覆盖，别去改仓库或全局的 git 配置。例如：',
    `  \`git -c ${flags.join(' -c ')} commit -m "..."\``,
    '- 身份值里有空格或特殊字符时，按 shell 的引号规则自行加引号。',
    '',
    '不用为这件事再问「主人」一次：按上面两条判断就好喵。',
  ].join('\n')
}
