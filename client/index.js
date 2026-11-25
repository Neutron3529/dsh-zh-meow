/**
 * 喵体中文的设置页（浏览器半侧）。
 *
 * 这是一个手写的 lazy-CJS 客户端 bundle：DSH 的客户端模块系统加载
 * `./client` 导出后，只执行 factory 注册，模块副作用在物化时运行。这里不依赖
 * 任何构建工具，也不引用第三方全家桶，只使用基座的 `react` 与官方
 * `settings.section` / `configForms` 能力。
 *
 * 页面读写 profile 顶层条目 `meow-team-config` 的 volatile 字段：
 *   - `ptc`（编码模式：PTC / 原生）
 *   - `coder.model` / `coder.effort`
 *   - `verifiers[]`（id、enabled、model、effort、mode）
 *
 * 模型与强度留空表示继承父 agent；保存即时生效。
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-zh-meow',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement

    const NS = 'settings.meowTeam'
    const ENTRY_ID = 'meow-team-config'
    const EFFORTS = ['', 'off', 'low', 'high', 'max']
    const DEFAULT_PREFIX_RULES = [
      { role: 'user', reasoning_content: '让我想想喵~' },
      { role: 'tool', reasoning_content: '让我看看喵~' },
    ]
    const DEFAULT_GIT_IDENTITY = {
      userName: '${model}.${effort}',
      emailLocal: '${provider}',
      emailDomain: 'dsh.meow',
    }

    const DICTS = {
      zh: {
        title: '喵体中文',
        note: '这里的配置对团队流程生效；保存后下一轮对话就会使用新配置。模型与强度留空表示继承 DSH 当前设置。',
        executor: '编码模式',
        ptc: 'PTC 模式（模型写 run_code 程序来调工具）',
        ptcHint: '默认开启：模型把多次工具调用写进一段程序，中间结果不占对话上下文。关掉则逐次直接调用工具。管家固定用原生模式（它没有命令工具，PTC 的 Node 能力会绕开它的边界）。宿主没有挂 PTC runtime 时自动退回原生模式。切换在下一轮生效。',
        mergeReadWrite: '合并读写（先读后写放进同一个 run_code 程序）',
        mergeReadWriteHint: '默认开启且只在 PTC 模式下生效：写文件撞上「file changed since it was read」这条 stale read 报错时，提示词会让模型就在同一个 run_code 程序里重新读、再写一次，而不是拆成「这一轮先读一条、下一轮再写一条」两次调用——拆开会让读到的全文进入对话，白白多一次全量缓存重传。写文件类工具的 SDK 描述也会多一句同样的提醒。关掉后这段指引与那句提醒都不再出现，其余行为不变。',
        deepseekPrefix: 'DeepSeek 前缀续写（Beta）',
        deepseekPrefixEnable: '启用前缀续写供应商',
        deepseekPrefixHint: '开启后，模型选择器会出现「DeepSeek Beta（前缀续写）」供应商；需要在会话模型选择器里选中它。使用 DEEPSEEK_API_KEY。关闭后该供应商会被移除，已选它的会话需要切回其它模型。',
        deepseekPrefixRules: '前缀规则',
        deepseekPrefixRulesHint: '每次请求先匹配原版最后一条消息的 role；命中后在该请求末尾追加一条 assistant 前缀消息。规则按顺序匹配，重复 role 时第一条生效；内容留空表示该 role 不插入。',
        deepseekPrefixToolsHint: 'DeepSeek 目前不允许工具定义与前缀续写同时出现（会返回 400 Function call should not be used with prefix）。带工具的 agent 请求会自动跳过前缀且不报错；无工具请求仍按规则插入。',
        deepseekPrefixRole: 'role',
        deepseekPrefixReasoning: 'reasoning_content',
        deepseekPrefixRolePlaceholder: 'user / tool / system / assistant / developer',
        deepseekPrefixReasoningPlaceholder: '例如：让我想想喵~',
        deepseekPrefixAddRule: '添加规则',
        deepseekPrefixRemoveRule: '删除',
        deepseekPrefixEmptyRules: '未配置规则：不会插入前缀。',
        deepseekPrefixBaseURL: '端点',
        deepseekPrefixBaseURLPlaceholder: 'https://api.deepseek.com/beta',
        deepseekPrefixBaseURLHint: '前缀续写必须使用 /beta 端点；留空回退默认值。',
        steward: '管家',
        stewardHint: '模型与强度继承 DSH 当前设置（在会话模型选择器里修改）。',
        coder: '码农',
        verifiers: '独立校验者',
        add: '添加校验者',
        remove: '删除',
        enabled: '启用',
        model: '模型',
        effort: '强度',
        mode: '模式',
        inherit: '（继承）',
        modelPlaceholder: '留空 = 继承（或写 provider/model）',
        emptyVerifiers: '未启用校验者：管家会直接采用码农交付。',
        unavailable: '设置服务不可用，无法读取配置。',
        loading: '正在读取配置…',
        saveFailed: '保存失败，请重试。',
        modeTwoRound: '两轮（先任务后问答）',
        modeOneShot: '一次拿全',
        gitIdentity: '提交身份（git）',
        gitUserName: 'user.name',
        gitEmail: 'user.email',
        gitEmailLocal: '前半',
        gitEmailDomain: '后半',
        gitIdentityHint: '模型执行 git commit 时用这个身份；主人当场指定了 git 用户就按主人说的。三段都可以写占位符 ${提供商} / ${模型名} / ${思考强度}（也认 ${provider} / ${model} / ${effort}），每次组装按当前模型与思考强度填充。三段全留空 = 不给模型任何 git 提交身份提示。',
      },
      en: {
        title: 'Meow Chinese',
        note: 'Applies to the team workflow. Leave model or effort empty to inherit the DSH setting; the next turn picks up saved changes.',
        executor: 'Coding mode',
        ptc: 'PTC mode (the model writes run_code programs to call tools)',
        ptcHint: 'On by default: the model folds several tool calls into one program, so intermediate results stay out of the conversation. Turn it off to call tools one by one. The steward always uses native mode (it has no shell, and PTC Node access would bypass its boundaries). Without a PTC runtime the plugin falls back to native mode. Changes apply on the next turn.',
        mergeReadWrite: 'Merge read and write into one run_code program',
        mergeReadWriteHint: 'On by default, PTC mode only: when a write hits the "file changed since it was read" stale-read error, the prompt tells the model to re-read and write again inside the same run_code program, instead of splitting it into one read call this turn and one write call the next — a split pushes the whole file text into the conversation and costs a full context re-upload. Write tools also gain one extra sentence in their SDK description. Turning it off removes both the section and that sentence; nothing else changes.',
        deepseekPrefix: 'DeepSeek prefix completion (Beta)',
        deepseekPrefixEnable: 'Enable the prefix-completion provider',
        deepseekPrefixHint: 'When enabled, a "DeepSeek Beta (prefix completion)" provider appears in the model picker; select it in the session model picker. Uses DEEPSEEK_API_KEY. Turning it off removes the provider; sessions still using it must switch back.',
        deepseekPrefixRules: 'Prefix rules',
        deepseekPrefixRulesHint: 'Each request matches the role of the original last message; a matching rule appends an assistant prefix message at the end of that request. Rules match in order; the first duplicate role wins. An empty reasoning_content disables that role.',
        deepseekPrefixToolsHint: 'DeepSeek currently rejects prefix completion together with tool definitions (HTTP 400 "Function call should not be used with prefix"). Requests that declare tools skip the prefix automatically and do not error; tool-free requests still insert it.',
        deepseekPrefixRole: 'role',
        deepseekPrefixReasoning: 'reasoning_content',
        deepseekPrefixRolePlaceholder: 'user / tool / system / assistant / developer',
        deepseekPrefixReasoningPlaceholder: 'e.g. 让我想想喵~',
        deepseekPrefixAddRule: 'Add rule',
        deepseekPrefixRemoveRule: 'Remove',
        deepseekPrefixEmptyRules: 'No rules: no prefix will be inserted.',
        deepseekPrefixBaseURL: 'Endpoint',
        deepseekPrefixBaseURLPlaceholder: 'https://api.deepseek.com/beta',
        deepseekPrefixBaseURLHint: 'Prefix completion requires the /beta endpoint; leave empty to use the default.',
        steward: 'Steward',
        stewardHint: 'Model and effort inherit the current DSH session setting (change it in the session model picker).',
        coder: 'Coder',
        verifiers: 'Independent verifiers',
        add: 'Add verifier',
        remove: 'Remove',
        enabled: 'Enabled',
        model: 'Model',
        effort: 'Effort',
        mode: 'Mode',
        inherit: '(inherit)',
        modelPlaceholder: 'Empty = inherit (or provider/model)',
        emptyVerifiers: 'No verifier enabled: the steward will accept the coder\'s delivery directly.',
        unavailable: 'Settings service unavailable.',
        loading: 'Loading settings…',
        saveFailed: 'Save failed. Try again.',
        modeTwoRound: 'Two rounds (task first, answers later)',
        modeOneShot: 'One shot (everything at once)',
        gitIdentity: 'Commit identity (git)',
        gitUserName: 'user.name',
        gitEmail: 'user.email',
        gitEmailLocal: 'local part',
        gitEmailDomain: 'domain',
        gitIdentityHint: 'The identity the model uses for git commit; an explicit git user from the user wins. All three fields accept ${提供商} / ${模型名} / ${思考强度} (also ${provider} / ${model} / ${effort}), filled with the current model and reasoning effort at assembly time. Leave all three empty = no git commit identity guidance at all.',
      },
    }

    const inputStyle = {
      minWidth: '220px',
      padding: '4px 8px',
      border: '1px solid rgba(127,127,127,0.45)',
      borderRadius: '6px',
      background: 'transparent',
      color: 'inherit',
      fontSize: '13px',
    }
    const selectStyle = { ...inputStyle, minWidth: '110px' }
    const rowStyle = { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }
    const labelStyle = { fontSize: '12px', opacity: 0.75 }
    const hintStyle = { fontSize: '12px', opacity: 0.65, lineHeight: 1.5 }
    const sectionStyle = {
      display: 'grid',
      gap: '10px',
      padding: '12px 14px',
      border: '1px solid rgba(127,127,127,0.22)',
      borderRadius: '10px',
    }
    const titleStyle = { fontSize: '13px', fontWeight: 600 }
    const buttonStyle = {
      padding: '4px 10px',
      border: '1px solid rgba(127,127,127,0.45)',
      borderRadius: '6px',
      background: 'transparent',
      color: 'inherit',
      cursor: 'pointer',
      fontSize: '12px',
    }

    /**
     * 订阅共享设置表单。
     *
     * `configForms.get()` 返回的是带 `this` 的控制器实例，直接把
     * `form.subscribe` / `form.getSnapshot` 当函数传进 React 会丢 `this`；
     * 所以由 apply 闭包提供已经绑定好的两个函数。
     * @param props - 槽位 props，含 `subscribe` 与 `getSnapshot`。
     * @returns 当前快照。
     */
    function useForm(props) {
      return React.useSyncExternalStore(props.subscribe, props.getSnapshot, props.getSnapshot)
    }

    /**
     * 渲染设置卡片。
     * @param props - 槽位 props，含 `form`、绑定好的订阅函数与本地化 `t`。
     * @returns 设置页元素树。
     */
    function MeowTeamSettings(props) {
      const form = props.form
      const t = typeof props.t === 'function' ? props.t : (key) => key
      const snapshot = useForm(props)
      const [failure, setFailure] = React.useState('')

      const save = (field, next) => {
        setFailure('')
        form.set(field, next).then((accepted) => {
          if (!accepted) setFailure(t('saveFailed'))
        }).catch(() => { setFailure(t('saveFailed')) })
      }

      if (snapshot.status === 'loading') return h('div', { style: hintStyle }, t('loading'))
      if (snapshot.status === 'unavailable' || snapshot.value === undefined) {
        return h('div', { style: hintStyle }, t('unavailable'))
      }

      const writable = snapshot.writable === true
      const coder = snapshot.value.coder ?? { model: '', effort: 'low' }
      const verifiers = Array.isArray(snapshot.value.verifiers) ? snapshot.value.verifiers : []
      // 缺省即开启：老配置里没有这个字段时，PTC 模式照旧生效。
      const ptc = snapshot.value.ptc !== false
      // 同样缺省即开启：老配置里没有这个字段时，「合并读写」指引照旧写进提示词。
      const mergeReadWrite = snapshot.value.mergeReadWrite !== false
      // git 身份模板：老配置里没有这些字段时显示默认模板，与宿主侧回落值一致。
      // 设置字段名（gitUserName…）与默认值对象的键（userName…）不同，这里显式对上。
      const gitTemplate = (field, fallbackKey) => typeof snapshot.value[field] === 'string'
        ? snapshot.value[field]
        : DEFAULT_GIT_IDENTITY[fallbackKey]
      const gitUserName = gitTemplate('gitUserName', 'userName')
      const gitEmailLocal = gitTemplate('gitEmailLocal', 'emailLocal')
      const gitEmailDomain = gitTemplate('gitEmailDomain', 'emailDomain')
      // 前缀规则是动态数组：老配置里没有字段时显示默认两条。
      const prefixEnabled = snapshot.value.deepseekPrefix === true
      const prefixRules = Array.isArray(snapshot.value.deepseekPrefixRules)
        ? snapshot.value.deepseekPrefixRules
        : DEFAULT_PREFIX_RULES
      const prefixBaseURL = typeof snapshot.value.deepseekPrefixBaseURL === 'string'
        ? snapshot.value.deepseekPrefixBaseURL
        : 'https://api.deepseek.com/beta'

      const updateCoder = (patch) => { save('coder', { ...coder, ...patch }) }
      const setVerifiers = (next) => { save('verifiers', next) }
      const updateVerifier = (index, patch) => {
        setVerifiers(verifiers.map((item, at) => at === index ? { ...item, ...patch } : item))
      }
      const removeVerifier = (index) => {
        setVerifiers(verifiers.filter((_item, at) => at !== index))
      }
      const addVerifier = () => {
        const used = new Set(verifiers.map(item => item.id))
        let number = 1
        while (used.has(`v${number}`)) number += 1
        setVerifiers([...verifiers, { id: `v${number}`, enabled: true, model: '', effort: 'high', mode: 'one-shot' }])
      }

      const setPrefixRules = (next) => { save('deepseekPrefixRules', next) }
      const updatePrefixRule = (index, patch) => {
        setPrefixRules(prefixRules.map((item, at) => at === index ? { ...item, ...patch } : item))
      }
      const removePrefixRule = (index) => {
        setPrefixRules(prefixRules.filter((_item, at) => at !== index))
      }
      const addPrefixRule = () => {
        setPrefixRules([...prefixRules, { role: 'user', reasoning_content: '' }])
      }

      const effortOptions = (current) => {
        const options = EFFORTS.slice()
        if (typeof current === 'string' && current.length > 0 && !options.includes(current)) options.push(current)
        return options
      }

      return h('div', { style: { display: 'grid', gap: '16px', padding: '4px 2px' } },
        h('div', { style: hintStyle }, t('note')),

        h('section', { style: sectionStyle },
          h('div', { style: titleStyle }, t('executor')),
          h('div', { style: rowStyle },
            h('input', {
              type: 'checkbox',
              checked: ptc,
              disabled: !writable,
              onChange: (event) => { save('ptc', event.target.checked) },
            }),
            h('span', { style: labelStyle }, t('ptc')),
          ),
          h('div', { style: hintStyle }, t('ptcHint')),
          h('div', { style: { ...rowStyle, marginTop: '6px' } },
            h('input', {
              type: 'checkbox',
              checked: mergeReadWrite,
              disabled: !writable,
              onChange: (event) => { save('mergeReadWrite', event.target.checked) },
            }),
            h('span', { style: labelStyle }, t('mergeReadWrite')),
          ),
          h('div', { style: hintStyle }, t('mergeReadWriteHint')),
        ),

        h('section', { style: sectionStyle },
          h('div', { style: titleStyle }, t('gitIdentity')),
          h('div', { style: rowStyle },
            h('span', { style: labelStyle }, t('gitUserName')),
            h('input', {
              key: `git-user-name-${snapshot.revision}`,
              defaultValue: gitUserName,
              disabled: !writable,
              style: { ...inputStyle, minWidth: '220px' },
              onBlur: (event) => { save('gitUserName', event.target.value) },
            }),
          ),
          h('div', { style: rowStyle },
            h('span', { style: labelStyle }, t('gitEmail')),
            h('input', {
              key: `git-email-local-${snapshot.revision}`,
              defaultValue: gitEmailLocal,
              disabled: !writable,
              style: { ...inputStyle, minWidth: '140px' },
              onBlur: (event) => { save('gitEmailLocal', event.target.value) },
            }),
            h('span', { style: labelStyle }, '@'),
            h('input', {
              key: `git-email-domain-${snapshot.revision}`,
              defaultValue: gitEmailDomain,
              disabled: !writable,
              style: { ...inputStyle, minWidth: '140px' },
              onBlur: (event) => { save('gitEmailDomain', event.target.value) },
            }),
          ),
          h('div', { style: hintStyle }, t('gitIdentityHint')),
        ),

        h('section', { style: sectionStyle },
          h('div', { style: titleStyle }, t('deepseekPrefix')),
          h('div', { style: rowStyle },
            h('input', {
              type: 'checkbox',
              checked: prefixEnabled,
              disabled: !writable,
              onChange: (event) => { save('deepseekPrefix', event.target.checked) },
            }),
            h('span', { style: labelStyle }, t('deepseekPrefixEnable')),
          ),
          h('div', { style: hintStyle }, t('deepseekPrefixHint')),
          h('div', { style: { ...hintStyle, marginTop: '4px' } }, t('deepseekPrefixRulesHint')),
          h('div', { style: { ...hintStyle, marginTop: '4px' } }, t('deepseekPrefixToolsHint')),
          prefixRules.length === 0
            ? h('div', { style: hintStyle }, t('deepseekPrefixEmptyRules'))
            : null,
          prefixRules.map((rule, index) => h('div', {
            key: `prefix-rule-${index}-${snapshot.revision}`,
            style: rowStyle,
          },
            h('input', {
              defaultValue: rule?.role ?? '',
              placeholder: t('deepseekPrefixRolePlaceholder'),
              disabled: !writable,
              style: { ...inputStyle, minWidth: '140px' },
              onBlur: (event) => { updatePrefixRule(index, { role: event.target.value }) },
            }),
            h('input', {
              defaultValue: rule?.reasoning_content ?? '',
              placeholder: t('deepseekPrefixReasoningPlaceholder'),
              disabled: !writable,
              style: inputStyle,
              onBlur: (event) => { updatePrefixRule(index, { reasoning_content: event.target.value }) },
            }),
            h('button', {
              type: 'button',
              style: buttonStyle,
              disabled: !writable,
              onClick: () => { removePrefixRule(index) },
            }, t('deepseekPrefixRemoveRule')),
          )),
          h('div', {},
            h('button', {
              type: 'button',
              style: buttonStyle,
              disabled: !writable,
              onClick: addPrefixRule,
            }, t('deepseekPrefixAddRule')),
          ),
          h('div', { style: rowStyle },
            h('span', { style: labelStyle }, t('deepseekPrefixBaseURL')),
            h('input', {
              key: `prefix-base-url-${snapshot.revision}`,
              defaultValue: prefixBaseURL,
              placeholder: t('deepseekPrefixBaseURLPlaceholder'),
              disabled: !writable,
              style: { ...inputStyle, minWidth: '320px' },
              onBlur: (event) => { save('deepseekPrefixBaseURL', event.target.value) },
            }),
          ),
          h('div', { style: hintStyle }, t('deepseekPrefixBaseURLHint')),
        ),

        h('section', { style: sectionStyle },
          h('div', { style: titleStyle }, t('steward')),
          h('div', { style: hintStyle }, t('stewardHint')),
        ),

        h('section', { style: sectionStyle },
          h('div', { style: titleStyle }, t('coder')),
          h('div', { style: rowStyle },
            h('span', { style: labelStyle }, t('model')),
            h('input', {
              key: `coder-model-${snapshot.revision}`,
              defaultValue: coder.model ?? '',
              placeholder: t('modelPlaceholder'),
              disabled: !writable,
              style: inputStyle,
              onBlur: (event) => { updateCoder({ model: event.target.value }) },
            }),
            h('span', { style: labelStyle }, t('effort')),
            h('select', {
              value: coder.effort ?? '',
              disabled: !writable,
              style: selectStyle,
              onChange: (event) => { updateCoder({ effort: event.target.value }) },
            }, effortOptions(coder.effort).map(value => h('option', { key: `coder-${value}`, value },
              value === '' ? t('inherit') : value))),
          ),
        ),

        h('section', { style: sectionStyle },
          h('div', { style: titleStyle }, t('verifiers')),
          verifiers.length === 0
            ? h('div', { style: hintStyle }, t('emptyVerifiers'))
            : null,
          verifiers.map((verifier, index) => h('div', { key: verifier.id ?? index, style: rowStyle },
            h('input', {
              type: 'checkbox',
              checked: verifier.enabled !== false,
              disabled: !writable,
              onChange: (event) => { updateVerifier(index, { enabled: event.target.checked }) },
              title: t('enabled'),
            }),
            h('span', { style: { ...labelStyle, minWidth: '28px' } }, verifier.id),
            h('input', {
              key: `verifier-${verifier.id}-${snapshot.revision}`,
              defaultValue: verifier.model ?? '',
              placeholder: t('modelPlaceholder'),
              disabled: !writable,
              style: inputStyle,
              onBlur: (event) => { updateVerifier(index, { model: event.target.value }) },
            }),
            h('select', {
              value: verifier.effort ?? '',
              disabled: !writable,
              style: selectStyle,
              onChange: (event) => { updateVerifier(index, { effort: event.target.value }) },
            }, effortOptions(verifier.effort).map(value => h('option', { key: `verifier-${value}`, value },
              value === '' ? t('inherit') : value))),
            h('select', {
              value: verifier.mode ?? 'one-shot',
              disabled: !writable,
              style: { ...selectStyle, minWidth: '180px' },
              onChange: (event) => { updateVerifier(index, { mode: event.target.value }) },
            },
            h('option', { value: 'two-round' }, t('modeTwoRound')),
            h('option', { value: 'one-shot' }, t('modeOneShot'))),
            h('button', {
              type: 'button',
              style: buttonStyle,
              disabled: !writable,
              onClick: () => { removeVerifier(index) },
            }, t('remove')),
          )),
          h('div', {},
            h('button', {
              type: 'button',
              style: buttonStyle,
              disabled: !writable,
              onClick: addVerifier,
            }, t('add')),
          ),
        ),

        failure.length > 0 ? h('div', { style: { ...hintStyle, color: '#e06c75' } }, failure) : null,
      )
    }

    /**
     * 浏览器半侧插件入口。
     * @param ctx - 客户端插件 context。
     */
    function apply(ctx) {
      const t = ctx.locale.bind(NS)
      ctx.effect(() => ctx.locale.register(NS, DICTS), 'zh-meow: settings locale')
      const form = ctx.configForms.get(ENTRY_ID)
      const subscribe = (listener) => form.subscribe(listener)
      const getSnapshot = () => form.getSnapshot()
      ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: 'meow-team',
        order: 30,
        label: () => t('title'),
        locale: NS,
        inject: () => ({ form, subscribe, getSnapshot }),
      }, MeowTeamSettings)), 'zh-meow: settings section')
    }

    return { inject: ['slots', 'locale', 'configForms'], apply }
  },
})
