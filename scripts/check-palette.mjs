/**
 * 马卡龙配色的对比度校验（`npm run check:palette`）。
 *
 * 为什么需要它：马卡龙配色天生「浅」，浅底 + 浅字很容易掉到 WCAG AA 以下。
 * Mac 的视网膜屏上看不出问题，千元安卓机上直接糊成一片。
 * 所以把「哪一对颜色必须达到多少对比度」写成断言，改色时跑一遍就知道有没有踩线。
 *
 * 改配色时的正确流程：先在这里加/改断言 → 跑脚本 → 红了就调色 → 全绿才写进 style.css。
 *
 * 脚本末尾会读 `src/style.css` 校验「断言里的十六进制 == 令牌实际值」，
 * 所以改色后忘了同步这里，会直接报哪一对过期了。
 */
import { readFileSync } from 'node:fs'

const pairs = [
  // 正文 / 次要文字
  ['--text', '#3a2f33', '--bg', '#fff9f5', 7, '正文在奶油底上'],
  ['--text', '#3a2f33', '--card', '#ffffff', 7, '正文在卡片上'],
  ['--muted', '#7a6b72', '--card', '#ffffff', 4.5, '次要文字在卡片上'],
  ['--muted', '#7a6b72', '--bg', '#fff9f5', 4.5, '次要文字在页面底上'],
  ['--muted', '#7a6b72', '--fill', '#fdf1f4', 4.5, '次要文字在浅粉填充上'],
  ['--ink-soft', '#5c4b52', '--fill', '#fdf1f4', 7, 'chip / tag 文字在浅粉填充上'],
  ['--ink-soft', '#5c4b52', '--chip-fill', '#fadbe4', 4.5, 'chip 文字在加深后的 chip 底上'],
  // 主色（树莓粉）
  ['--primary', '#c93e60', '--card', '#ffffff', 4.5, '主色作为文字'],
  ['--primary-dark', '#a02c48', '--card', '#ffffff', 6, '深主色文字'],
  ['--primary-dark', '#a02c48', '--primary-soft', '#ffe8ee', 4.5, '深主色在浅主色底上'],
  ['#fff', '#ffffff', '--primary', '#c93e60', 4.5, '主按钮白字'],
  ['#fff', '#ffffff', '--primary-dark', '#a02c48', 6, '主按钮按下态白字'],
  ['--primary', '#c93e60', '--nav', '#fffdfb', 4.5, '导航选中态'],
  ['#fff', '#ffffff', '--text', '#3a2f33', 7, '深底提示条白字'],
  // 转盘扇区：浅糖果底 + 深墨字，六色马卡龙
  ['--candy-berry-ink', '#8e2f46', '--candy-berry', '#f9b9c8', 4.5, '转盘·树莓'],
  ['--candy-peach-ink', '#8f411b', '--candy-peach', '#ffd3b6', 4.5, '转盘·蜜桃'],
  ['--candy-lemon-ink', '#82600f', '--candy-lemon', '#ffeaa7', 4.5, '转盘·柠檬'],
  ['--candy-mint-ink', '#276341', '--candy-mint', '#b8e6ce', 4.5, '转盘·薄荷'],
  ['--candy-sky-ink', '#2a5f8f', '--candy-sky', '#c3e0f7', 4.5, '转盘·海盐'],
  ['--candy-taro-ink', '#5f4b93', '--candy-taro', '#dcd0f5', 4.5, '转盘·香芋'],
  // 状态色
  ['--danger', '#c0392f', '--card', '#ffffff', 4.5, '删除/危险文字'],
  // 启用 ｜ 停用 两段式开关（1.9.4）
  //
  // 这两条是返工换来的。第一版选中段用 --candy-berry (#f9b9c8) + 白字，
  // 看着「干净」，实际只有 1.64:1 —— 浅底白字方向反了，用户说「颜色太淡了」。
  // 未选中段用 --muted 压在 #ede1e5 上也才 3.95:1。
  // 现在：选中 = --primary 实心，未选中 = --ink-soft，两条都过线。
  ['#fff', '#ffffff', '--primary', '#c93e60', 4.5, '启用段白字在实心主色上'],
  ['--ink-soft', '#5c4b52', '--seg-fill', '#ede1e5', 4.5, '停用段灰字在开关底上'],
  // —— 统一「选中」填充 ——
  //
  // 这两条是「颜色好丑」量出来的账。原先「已选中」在 5 个文件里是 5 个不同的粉，
  // 而且渐变浅端压白字只有 1.96:1：白星落在 #ff9db4 一侧几乎看不见，
  // 同一颗星从左上到右下明暗差一倍多。
  //
  // 1.9.7 先把两端压深救对比度（#c33c5d / #a02c48）—— 用户随即指出
  // 「我不是说了收藏和启停的颜色太深了吗」：方向修反了。
  // 1.9.8 改成**浅底 + 深字**，两端各压 --accent-ink 断言。
  // 注意断言的是「深莓字 vs 渐变端」，不再是「白字 vs 渐变端」：
  // 底色转浅之后，白字压上去只有 1.9:1 —— 那正是要防的退化。
  ['--accent-ink', '#7d2440', '--accent-hi', '#fbc9d6', 4.5, '选中态渐变浅端深莓字'],
  ['--accent-ink', '#7d2440', '--accent-lo', '#f7a3b8', 4.5, '选中态渐变深端深莓字'],
  // 反过来守住「不许再有人把字改回白色」
  ['#fff', '#ffffff', '--accent-hi', '#fbc9d6', 4.5, '白字压浅端（必须失败，防退化）', true],
  // 未选中态：中性底上的主色描边星（图标门槛 3:1）
  ['--primary', '#c93e60', '--neutral-fill', '#f4eff1', 3, '未选中描边星在中性底上'],
  ['--ink-soft', '#5c4b52', '--neutral-fill', '#f4eff1', 4.5, '未启用文字在中性底上'],
  // 选中 vs 未选中：形状是主通道，但底色也要拉开到肉眼可分（≥1.25）
  ['--accent-lo', '#f7a3b8', '--neutral-fill', '#f4eff1', 1.25, '选中 / 未选中底色可分'],
  // 「只看收藏」筛选上的小星。原先是 rgba(201,62,96,0.32)，压白底只有 1.60:1，
  // 淡到看不见 —— 而它是这个筛选唯一的图标提示。装饰性图标也按 3:1 要求。
  ['#d0607c', '#d0607c', '--card', '#ffffff', 3, '筛选小星（未激活）'],
  // —— 收藏星：白星 → 金星（1.14.3）——
  //
  // 用户原话「默认收藏是白星，点击收藏显示金色的星星」。
  // 金色是**新色相**，不是又一档粉色：粉在这套界面里已经代表「主色 / 选中」，
  // 再用粉色深浅区分收藏状态，会和旁边的红心糊成同一件事。
  //
  // 星色 vs 金底必须 ≥3（图标门槛）：深金 #6b4d04 压在 #f7c948 上 4.99:1。
  // 反过来试过「浅金底 + 浅金星」，1.66:1 —— 浅底浅图，和 1.9.7 那次翻车同款。
  ['--gold-ink', '#6b4d04', '--gold', '#f7c948', 3, '已收藏金星在金底上'],
  // 已收藏 / 未收藏的**底色**也要拉开：用户明确要求「背景色也改」。
  // 金底压未收藏的中性底 1.38:1 —— 星形之外的第二通道，余光能扫到。
  ['--gold', '#f7c948', '--neutral-fill', '#f4eff1', 1.25, '已收藏 / 未收藏的圆底可分'],
  // —— 启停按钮：红心 / 灰心（1.14.3）——
  //
  // 用户原话「做成心型，不要文字了，默认是红色，代表喜欢吃，
  // 点一下是灰心，代表不喜欢吃，背景色也改」。
  // 红心 = 爱吃（= 原来的「启用」），灰心 = 不爱吃（= 「停用」）。
  // 心色 vs 心底下限 3（图标门槛），两条都复用已有糖果对，没有新数字：
  ['--candy-berry-ink', '#8e2f46', '--candy-berry', '#f9b9c8', 3, '红心（爱吃）在树莓底上'],
  // 灰心压在 --seg-fill 上 6.39:1，就是上面「停用段灰字」那一对 —— 复用。
  // 两态**底色**之间 1.29:1：红底 / 灰底换的是色相而不只是明度，
  // 所以下限取 1.25（和「选中 / 未选中底色可分」同一条尺子）。
  ['--candy-berry', '#f9b9c8', '--seg-fill', '#ede1e5', 1.25, '爱吃 / 不爱吃的底色可分'],
]

function luminance(hex) {
  const v = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]
}

function ratio(a, b) {
  const l1 = luminance(a)
  const l2 = luminance(b)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

let failed = 0
for (const [fname, fg, bname, bg, min, note, invert] of pairs) {
  const r = ratio(fg, bg)
  /*
   * invert = 这条断言**期望失败**，用来看住「不许改回去」。
   *
   * 为什么需要：1.9.7 把字色从白色改成深莓色，但对比度检查只验「当前这一对」，
   * 下一个人把 `color: #fff` 写回来时，只要没人再跑一遍断言就发现不了。
   * 哨兵把「白字压浅粉必然不合格」这件事本身也变成一条可执行的事实 ——
   * 万一哪天 --accent-hi 又被改深、白字忽然达标了，这条会立刻变红提醒重新评估。
   */
  const pass = invert ? r < min : r >= min
  if (!pass) failed++
  console.log(
    `${pass ? 'PASS' : 'FAIL'}  ${r.toFixed(2)} : 1  (${invert ? '必须 <' : '需要 ≥'} ${min})  ${note}  [${fname} on ${bname}]`,
  )
}

if (failed) {
  console.error(`\n${failed} 组配色未达对比度要求`)
  process.exitCode = 1
} else {
  console.log('\n全部配色达到对比度要求')
}

/*
 * —— 令牌同步检查：断言里的色值必须等于 style.css 里真实的令牌值 ——
 *
 * 这一段是补一个**真出过事**的漏洞：上面 `pairs` 里的十六进制是手抄的，
 * 脚本从不读 style.css。于是 1.9.8 把 --accent-hi 从 #c33c5d 改成 #fbc9d6 后，
 * 断言仍在拿旧值算分，照样全绿 —— 换句话说，**改错了颜色它也不会红**。
 * 反向验证时注入旧值，脚本纹丝不动，才暴露出这一点。
 *
 * 现在把「手抄值 == 令牌实际值」也变成断言：
 * 改了 style.css 却没同步 `pairs`，这里会直接报出哪一对过期了。
 */
const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8')
const tokenRe = /--([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g
const tokens = new Map()
for (const m of css.matchAll(tokenRe)) tokens.set(`--${m[1]}`, m[2].toLowerCase())

let stale = 0
const seen = new Set()
for (const [fgName, fgHex, bgName, bgHex] of pairs) {
  for (const [name, hex] of [
    [fgName, fgHex],
    [bgName, bgHex],
  ]) {
    // 只看真令牌（--xxx）；'#fff' 这种字面色值没有对应声明，跳过
    if (!name.startsWith('--') || seen.has(`${name}=${hex}`)) continue
    seen.add(`${name}=${hex}`)
    const actual = tokens.get(name)
    if (actual === undefined) {
      console.error(`FAIL  ${name} 在 style.css 里找不到定义（断言里写的是 ${hex}）`)
      stale++
    } else if (actual !== hex.toLowerCase()) {
      console.error(`FAIL  ${name} 已过期：断言写 ${hex}，style.css 实际 ${actual}`)
      stale++
    }
  }
}

if (stale) {
  console.error(`\n${stale} 个令牌与 style.css 不一致 —— 改色后请同步 pairs 里的值`)
  process.exitCode = 1
} else {
  console.log(`令牌同步：${seen.size} 个令牌与 style.css 一致`)
}
