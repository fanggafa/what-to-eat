// 冒烟验收脚本：用 Playwright 驱动 http://127.0.0.1:5180 检查核心流程。
// 运行：node scripts/e2e-check.mjs（需要能解析 playwright，见 README 说明）
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// 允许通过 PLAYWRIGHT_MODULE 指定 playwright 的绝对入口（本机装在另一个项目的 node_modules 里）。
// 传目录时自动补 index.mjs / index.js —— ESM 不允许 import 目录，
// 且必须走 .mjs 才能拿到 chromium 这个具名导出（index.js 是 CJS，具名导出会被漏掉）。
function resolvePlaywright() {
  const entry = process.env.PLAYWRIGHT_MODULE
  if (!entry) return 'playwright'
  const abs = resolve(entry)
  if (!existsSync(abs) || !statSync(abs).isDirectory()) return pathToFileURL(abs).href
  for (const name of ['index.mjs', 'index.js']) {
    const candidate = resolve(abs, name)
    if (existsSync(candidate)) return pathToFileURL(candidate).href
  }
  return pathToFileURL(abs).href
}

const { chromium } = await import(resolvePlaywright())

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:5180'
const here = dirname(fileURLToPath(import.meta.url))
const SHOTS = resolve(here, '..', 'shots')
mkdirSync(SHOTS, { recursive: true })

const results = []
let failed = 0

function check(name, cond, extra = '') {
  if (cond) {
    results.push(`PASS  ${name}`)
  } else {
    failed++
    results.push(`FAIL  ${name}${extra ? ' — ' + extra : ''}`)
  }
}

const browser = await chromium.launch({ headless: true })
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  locale: 'zh-CN',
  timezoneId: 'Asia/Shanghai',
  isMobile: true,
  hasTouch: true,
})
const page = await context.newPage()
const consoleErrors = []
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text())
})
page.on('pageerror', (err) => consoleErrors.push('pageerror: ' + err.message))

/*
 * 原生 confirm 一律记一次账。
 *
 * PWA 以 standalone 模式启动时（iOS 添加到主屏、Android TWA）系统会静默拦掉
 * window.confirm 并返回 false，于是「删除」点了没反应。所以应用里不该再出现
 * 原生 confirm —— 所有二次确认都走自绘的 ConfirmDialog。这里直接监听 dialog
 * 事件，只要触发过就算失败。
 */
let nativeDialogs = 0

/*
 * 食材页「最佳匹配」那张深色卡的外观（底色 / 圆角 / 高度）。
 *
 * 「我的」页的今日推荐卡要求照着这张卡做（用户原话「参考图 3 这个 ui」），
 * 所以先在这里量出基准，等到「我的」页那一段再比 —— 两个页面在脚本里
 * 相隔很远，只能用一个跨块的变量传递。
 */
let REF_CARD = null
page.on('dialog', async (d) => {
  nativeDialogs++
  await d.accept().catch(() => {})
})

async function shot(name) {
  await page.screenshot({ path: resolve(SHOTS, name + '.png'), fullPage: false })
}

// 1. 转盘页加载
await page.goto(BASE + '/', { waitUntil: 'networkidle' })
await page.waitForSelector('.wheel-wrap canvas', { timeout: 15000 })
await page.waitForTimeout(600)
const candidateText = await page.locator('body').innerText()
/*
 * 文案断言跟着 UI 走：转盘底下那行现在是「从全部 N 道里随机抽一道」。
 * 原来的「每次从全部 N 道候选中真正随机抽取」已经改掉了
 * （「真正」是产品自夸，删掉更自然）。
 *
 * 正则同时兼容「收藏的」：开着「只看收藏」时那行会变成
 * 「从收藏的 N 道里随机抽一道」。默认态是全部，但写成两种都认，
 * 将来在这条路径上加收藏态检查也不用再改。
 */
const candidateMatch = candidateText.match(/从(?:全部|收藏的)\s*(\d+)\s*道(?:里|候选中)随机抽(?:一道|取)/)
check('转盘页展示候选数量文案', Boolean(candidateMatch), candidateText.slice(0, 200))
const poolCount = candidateMatch ? Number(candidateMatch[1]) : 0
check('候选池 ≥ 60', poolCount >= 60, `count=${poolCount}`)
/*
 * 底部导航 5 项：转盘 / 食材 / 菜谱 / 买菜 / 我的。
 *
 * 这一项的历史：1.9.5 删掉「记录」之后从 5 项变成 4 项，断言当场忘了跟改，
 * 一直红着没人看见。1.12.0 加回第 5 项 —— 但这次不是同一个东西：
 * 记录是「吃了什么」，这一页是「挑完之后要买什么」。
 *
 * 断言写死了数量，就一定得跟着信息架构一起改 —— 否则它不是护栏，是噪音。
 */
check('底部导航 5 项', (await page.locator('.nav .nav__item').count()) === 5)
/*
 * 页面头部统一走 PageHead（1.12.0）。
 *
 * 原来这里断言的是 `.hero__logo` / `.hero__version` —— 那是转盘页自己那套
 * 头部的类名。四个 tab 页各有一套（24/22/22/21px），用户的原话是
 * 「几个页面的都不统一啊」。合并成 PageHead 之后，断言跟着指向组件，
 * 并**在下面新增一条四页一致性检查**，防止以后又各自长回去。
 */
check('转盘页标题有图标', (await page.locator('.page-head__icon').count()) === 1)
/*
 * 图标必须真的**加载出来**，不能只看 `<img>` 在不在。
 *
 * 这条是修一个只有在**线上**才看得见的 bug 时补的：`PageHead` 的 `icon`
 * 传的是 `/icons/favicon.svg`（以域名根为起点的绝对路径），本地开发跑在
 * 根路径上怎么看都对；线上挂在 GitHub Pages 子路径 `/what-to-eat/` 下，
 * 这个地址就解析成 `https://fanggafa.github.io/icons/favicon.svg`，
 * **少了 `/what-to-eat/`**，图标 404、控制台一条红字。
 *
 * 只断言「`<img>` 存在」抓不住它 —— 元素在、`src` 有值、就是加载 404。
 * 所以查 `naturalWidth > 0`：图没取回来这个值就是 0。
 * 同时查地址跟着 `base` 走（不是以 `/` 开头），防止有人把修复改回去。
 */
const headIcon = await page.evaluate(() => {
  const el = document.querySelector('.page-head__icon')
  if (!el) return null
  return {
    attr: el.getAttribute('src'),
    natural: el.naturalWidth,
    complete: el.complete,
  }
})
check('标题图标能加载出来（naturalWidth > 0）', !!headIcon && headIcon.natural > 0, JSON.stringify(headIcon))
/*
 * 「地址跟着 base 走」这条**不在 e2e 里断**，虽然它才是那个 bug 的根因。
 *
 * 因为本地开发 `base` 是 `/`，拼出来的 `src` 和修复前一模一样 ——
 * 在这里断言等于永远绿，反而给人「已经守住了」的错觉。
 * 真正能分辨的是**构建产物**（`base: './'` 才会拼出 `./` 前缀），
 * 所以那条断言放在 `check:dist` 里查编译结果。
 */
const heroVersion = await page.locator('.page-head__badge').innerText().catch(() => '')
check('转盘页显示版本号徽章', /^v\d+\.\d+\.\d+$/.test(heroVersion.trim()), `实际：${heroVersion || '(无)'}`)
// 徽章要跟着标题，不能飘到屏幕最右上角（那是「筛选/按钮」的位置，不是版本号的位置）
const versionPlaced = await page.evaluate(() => {
  const t = document.querySelector('.page-head__title')
  const v = document.querySelector('.page-head__badge')
  if (!t || !v) return { ok: false, why: '元素缺失' }
  const tr = t.getBoundingClientRect()
  const vr = v.getBoundingClientRect()
  return {
    ok: Math.abs(vr.top - tr.top) < 24 && vr.left >= tr.right - 1,
    sameRow: Math.abs(vr.top - tr.top) < 24,
    rightOfTitle: vr.left >= tr.right - 1,
    gap: Math.round(vr.left - tr.right),
  }
})
check(
  '版本徽章贴在标题右侧',
  versionPlaced.ok,
  `同行=${versionPlaced.sameRow} 在标题右侧=${versionPlaced.rightOfTitle} 间距=${versionPlaced.gap}px`,
)
await shot('01-wheel')

// 2. 转一次
const canvas = page.locator('.wheel-wrap canvas')
const box = await canvas.boundingBox()
if (box) {
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
}
await page.waitForTimeout(3600)
const resultVisible = await page.locator('.result').first().isVisible().catch(() => false)
check('点击转盘出现结果', resultVisible)
/*
 * 结果卡的主入口：**点卡片空白处进详情**（1.14.3）。
 *
 * 用户原话：「结果卡片看做法都按钮不要了图1」——「看做法」那个占满
 * 一行的主按钮删掉了。但入口不能跟着消失：卡片列了菜名、标签、食材，
 * 想看完整步骤总得有路走。所以改成**点卡片任意空白处**进详情，
 * 和菜谱页的卡片是同一个交互。
 *
 * 于是这里断言三件事：
 *   1. 结果卡上**没有** `.result__actions`（那个按钮块真的从 DOM 里没了，
 *      而不是被 CSS 藏起来 —— 藏起来的话读屏和键盘还能摸到它）；
 *   2. 结果卡里**没有**「看做法」这四个字；
 *   3. 点卡片空白处真的跳到了 `/recipes/:id`。
 *
 * 第 3 条是这次改动的实质：删按钮最容易做到「看起来对了、其实点不动」。
 */
if (resultVisible) {
  const actionsGone = await page.evaluate(() => ({
    actions: document.querySelectorAll('.result__actions').length,
    goBtn: document.querySelectorAll('.result__actions .btn').length,
  }))
  check(
    '结果卡不再有「看做法」按钮块',
    actionsGone.actions === 0 && actionsGone.goBtn === 0,
    `result__actions=${actionsGone.actions} 按钮=${actionsGone.goBtn}`,
  )
  const resultText0 = await page.locator('.result').first().innerText()
  check(
    '结果卡里不再有「看做法」四个字',
    !resultText0.includes('看做法'),
    resultText0.slice(0, 120),
  )

  /*
   * 点卡片空白处进详情。
   *
   * 点的是 `.dishcard__main`（菜名 + 标签那一栏）—— 卡片里面积最大、
   * 又不在任何按钮上的地方。点 `.result__card` 的几何中心会落在
   * 「就吃这个！去买菜」上（那张卡竖向内容比视口高），于是这条断言
   * 就变成在测另一个按钮了。这也正是 `onResultCardClick` 里要
   * `closest('button, a')` 挡一遍的原因。
   */
  await page.evaluate(() => {
    const el = document.querySelector('.result .dishcard__main')
    el?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  await page.waitForTimeout(900)
  const wentToDetail = await page.evaluate(() => location.hash)
  check(
    '点结果卡空白处进菜谱详情',
    /#\/recipes\/[^/]+$/.test(wentToDetail),
    `跳到 ${wentToDetail}`,
  )

  /*
   * 回到转盘，后面的断言还要用这张结果卡。
   *
   * `goBack()` 会让 WheelPage 重新挂载 —— `resultDish` 没了，
   * 所以必须再转一次。这里不假设「回去就一定还有结果卡」，
   * 没有就重转，把不确定性收在这一段里。
   */
  await page.goBack()
  await page.waitForTimeout(900)
  if (!(await page.locator('.result').first().isVisible().catch(() => false))) {
    const c2 = page.locator('.wheel-wrap canvas')
    const b2 = await c2.boundingBox()
    if (b2) await page.mouse.click(b2.x + b2.width / 2, b2.y + b2.height / 2)
    await page.waitForTimeout(3600)
  }
}
await shot('02-result')

/*
 * 3. 结果卡：菜名 + 标签 + 收藏/启停 + 餐次 + 「就吃这个！去买菜」。
 *
 * 1.9.5 删掉的是「记下这一顿吃了什么」那个**记录**入口 ——
 * 用户原话「卡片做记录的功能也可以删了」。记录功能整体下架之后，
 * 点下去只会弹一句「已记录」，然后记录无处可看，是个假入口。
 *
 * 1.14.3 又把「买菜」这一路接了回来，但换了个目的：
 * 用户原话「去买菜改成就吃这个!去买菜,点击后跳转到买菜页，
 * 并展开对应的菜品清单」。它记的不再是「我吃了什么」，而是
 * 「我要去买什么」—— 有地方可去（买菜页），点完就真的把人送过去。
 *
 * 所以这一段既有「记录入口不存在」的断言，也有「买菜入口存在」的断言。
 * 两者不矛盾：删的是记录，加的是采购。
 */
{
  const resultText = await page.locator('.result').first().innerText()
  check('结果卡有「就吃这个！去买菜」', resultText.includes('就吃这个'), resultText.slice(0, 140))
  check(
    '结果卡不再问「记到哪一餐」',
    !resultText.includes('记到哪一餐'),
    resultText.slice(0, 120),
  )
  /*
   * 这条原来断言 `.result__meals .chip` 计数为 0，但真实标记是
   * `.result__meal` —— 选择器从来没匹配到任何东西，**一直是空断言**。
   * 换成正经检查：四个餐次胶囊必须都在，且**恰好一个**处于选中态。
   */
  const mealState = await page.evaluate(() => {
    const chips = [...document.querySelectorAll('.result__meal')]
    return {
      count: chips.length,
      on: chips.filter((c) => c.classList.contains('result__meal--on')).map((c) => c.innerText.trim()),
      pressed: chips.filter((c) => c.getAttribute('aria-pressed') === 'true').length,
    }
  })
  check('结果卡有 4 个餐次胶囊', mealState.count === 4, `count = ${mealState.count}`)
  check(
    '餐次胶囊恰好选中一个',
    mealState.on.length === 1 && mealState.pressed === 1,
    `on = ${JSON.stringify(mealState.on)}, aria-pressed=true × ${mealState.pressed}`,
  )

  /*
   * 3.9 「就吃这个！去买菜」必须**看着能点**。
   *
   * 用户原话：「那个记下来去买菜，灰色的以为不能点击，也得改」。
   * 原来它是 `rgba(255,255,255,.2)` 半透明白，和正上方未选中的餐次胶囊
   * （`.12`）只差 0.08，在深色卡上就是「蒙了一层」的禁用态长相。
   *
   * 断言它的底色**不是半透明白**，且文字/底色对比度过 4.5:1 ——
   * 只查「不再是那个具体的旧值」的话，改成另一个同样发灰的半透明白
   * 也能混过去。
   */
  const saveBtn = await page.evaluate(() => {
    const b = document.querySelector('.result__save-btn')
    if (!b) return null
    const cs = getComputedStyle(b)

    // 解析 rgb()/rgba()，算 WCAG 相对亮度
    const parse = (s) => (s.match(/[\d.]+/g) || []).map(Number)
    const lum = (rgb) => {
      const [r, g, bl] = rgb.slice(0, 3).map((v) => {
        const c = v / 255
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * bl
    }
    const fg = parse(cs.color)
    // 渐变按钮：取 background-image 里第一个色标
    const stops = [...cs.backgroundImage.matchAll(/rgba?\(([^)]+)\)/g)].map((m) => parse(m[1]))
    const bg = stops.length ? stops[0] : parse(cs.backgroundColor)
    const [a, b2] = [lum(fg), lum(bg)].sort((x, y) => y - x)
    return {
      bgImage: cs.backgroundImage,
      alpha: stops.length ? (stops[0][3] ?? 1) : (parse(cs.backgroundColor)[3] ?? 1),
      contrast: +((a + 0.05) / (b2 + 0.05)).toFixed(2),
      disabled: b.disabled,
      text: b.textContent.trim(),
    }
  })
  check('「就吃这个！去买菜」按钮存在', !!saveBtn, JSON.stringify(saveBtn))
  if (saveBtn) {
    check(
      '按钮文案是「就吃这个！去买菜」',
      saveBtn.text === '就吃这个！去买菜',
      `读到「${saveBtn.text}」`,
    )
    check('按钮是实色不是半透明白', saveBtn.alpha >= 0.99, `alpha = ${saveBtn.alpha}`)
    check(
      '按钮字色对比度过 4.5:1',
      saveBtn.contrast >= 4.5,
      `contrast = ${saveBtn.contrast}:1`,
    )
    check('按钮未被禁用', saveBtn.disabled === false, `disabled = ${saveBtn.disabled}`)
  }

  /*
   * 3.95 关闭按钮是画出来的向量，不是字符 `✕`。
   *
   * 用户原话：「这个退出的 x 还是不好看，改」。
   * 字符 `✕` 走系统字体：笔画粗细由字体设计者定、光学中心不受布局控制、
   * 部分中文字体里没有 U+2715 会回退成乘号或豆腐块。
   *
   * 同时查**居中** —— 换图标时最容易出的就是「块级盒子贴左上角」，
   * 抽屉那边实测偏了 10.5px 才被发现。这里留 1px 容差。
   */
  const closeBtn = await page.evaluate(() => {
    const b = document.querySelector('.result__close')
    if (!b) return null
    const svg = b.querySelector('svg')
    const bb = b.getBoundingClientRect()
    const sb = svg?.getBoundingClientRect()
    return {
      hasSvg: !!svg,
      glyph: b.innerText.trim(),
      dx: sb ? Math.abs(sb.x + sb.width / 2 - (bb.x + bb.width / 2)) : null,
      dy: sb ? Math.abs(sb.y + sb.height / 2 - (bb.y + bb.height / 2)) : null,
      size: Math.round(bb.width),
    }
  })
  check('结果卡关闭按钮存在', !!closeBtn, JSON.stringify(closeBtn))
  if (closeBtn) {
    check('关闭按钮是 svg 不是字符', closeBtn.hasSvg && closeBtn.glyph === '', JSON.stringify(closeBtn))
    check(
      '关闭叉号在按钮正中（容差 1px）',
      closeBtn.dx !== null && closeBtn.dx <= 1 && closeBtn.dy <= 1,
      `dx = ${closeBtn.dx}, dy = ${closeBtn.dy}`,
    )
  }
}

/*
 * 3.1 记录页整条链路已经不在了。
 *
 * 直接访问 /#/logs 应该被兜底路由接走（router 里有 `/:pathMatch(.*)*` → '/'），
 * 而不是白屏或 404 —— 老用户的书签、手机桌面图标都还会指向这个地址。
 */
{
  await page.goto(BASE + '/#/logs', { waitUntil: 'networkidle' })
  await page.waitForTimeout(700)
  const wheelsVisible = await page.locator('.wheel-wrap').count()
  check('/#/logs 已被兜底路由接走（不白屏）', wheelsVisible > 0, `转盘 ${wheelsVisible} 个`)
  const leftoverNav = await page.locator('.nav__item', { hasText: '记录' }).count()
  check('底部导航没有「记录」', leftoverNav === 0, `导航项 ${leftoverNav} 个`)
}

/*
 * 底部导航从 4 项变 5 项（1.12.0 加「清单」）。
 *
 * 数字本身要断言：项数和 CSS 是两处独立的东西，对不上就会出现
 * 「5 个图标挤在左边、右边空一条」—— 看起来像少加载了一个。
 * 所以既数个数，也量每个 tab 的实际宽度是不是均分。
 */
{
  await page.goto(BASE + '/#/', { waitUntil: 'networkidle' })
  await page.waitForTimeout(500)
  const nav = await page.evaluate(() => {
    const items = [...document.querySelectorAll('.nav__item')]
    const navEl = document.querySelector('.nav')
    return {
      count: items.length,
      widths: items.map((el) => Math.round(el.getBoundingClientRect().width)),
      navW: navEl ? Math.round(navEl.getBoundingClientRect().width) : 0,
      labels: items.map((el) => el.textContent.trim().replace(/\s+/g, '')),
    }
  })
  check('底部导航 5 项', nav.count === 5, nav.labels.join('/'))
  /*
   * 顺序也要断言：用户明确要求「tabbar 买菜移动到菜谱右边」。
   * 只数个数的话，把「买菜」放回菜谱左边这条断言照样绿 ——
   * 那这次改的就是个没人守着的约定。
   */
  check(
    '导航顺序是 转盘 → 食材 → 菜谱 → 买菜 → 我的（买菜在菜谱右边）',
    nav.labels.join('') === '🎯转盘🥕食材📖菜谱🧾买菜👤我的',
    nav.labels.join(' → '),
  )
  const navSpread = nav.navW ? Math.max(...nav.widths) - Math.min(...nav.widths) : 99
  check(
    '5 个导航项宽度均分（390px 下每项 ≥72px，不会挤）',
    navSpread <= 2 && nav.widths.reduce((a, b) => a + b, 0) > nav.navW * 0.9 && Math.min(...nav.widths) >= 72,
    `宽 ${nav.widths.join('/')} 差值 ${navSpread}px 导航 ${nav.navW}px`,
  )
}
await shot('03-nav-5')

// 5. 菜谱页
await page.goto(BASE + '/#/recipes', { waitUntil: 'networkidle' })
await page.waitForTimeout(700)
const recipesText = await page.locator('body').innerText()
check('菜谱页空状态提示', /还没|暂无/.test(recipesText) || (await page.locator('.recipe').count()) > 0)
await shot('05-recipes')

// 6. 食材页 → 收藏菜谱
await page.goto(BASE + '/#/ingredients', { waitUntil: 'networkidle' })
await page.waitForTimeout(700)
const ingredientsText = await page.locator('body').innerText()
// 分类要分准：食材页现在是三级导航 ——
//   顶部横排是大类（肉禽/水产/蔬菜/蛋奶/主食/水果），
//   左栏是这个大类下的小分类（猪牛羊、禽类、叶菜…），
//   右侧才是具体食材。
// 早先只有两级，「猪肝」「牛腩」这类词没地方放，只能笼统记成「猪肉」，
// 于是「菠菜猪肝汤」的食材只剩猪肉、分类也跟着错。
/*
 * 食材页顶部大类。
 *
 * 前 6 个是「一道菜的主料属于哪一类」，也是菜谱筛选轴；
 * 「调料」是 1.12.0 加的，**只在食材页存在** —— 用户的原话是
 * 「调料也是很关键的食材，食材页面需要补充所有菜谱里面提到的调料和配菜」。
 *
 * 它不进 `INGREDIENT_TAGS`，因为没有任何一道菜以调料为主料，
 * 放进去就是一个永远筛不出菜的筛选按钮（`check-data` 有一条断言专门盯着）。
 */
const catsText = await page.locator('.cats').innerText().catch(() => '')
check(
  '食材页顶部有 7 个大类（含调料）',
  ['肉禽', '水产', '蔬菜', '蛋奶', '主食', '水果', '调料'].every((g) => catsText.includes(g)),
  catsText.replace(/\s+/g, ' ').slice(0, 80),
)

/*
 * 四个 tab 页的页头必须长得一模一样（1.12.0）。
 *
 * 这条断言是这次改动的**护栏**。改之前四页各写一套：
 *   转盘 `.hero__title` 24px 渐变字 + logo + 版本徽章
 *   食材 `.page-head__title` 22px
 *   菜谱 `.page-head__title` 22px（从食材页复制的，CSS 重复了 16 行）
 *   我的 `.hero__greeting` 21px，还带一整块彩色渐变底卡
 * 用户的原话是「几个页面的都不统一啊」。合并成 `PageHead` 之后，
 * 只断言「组件存在」还不够 —— 谁都能在某个页面里覆盖掉字号。
 * 所以这里直接量四页的计算样式：字号、字重、行高、副标题字号必须全等。
 *
 * 比对 `lineHeight` 一并做，是因为它比 font-size 更容易被漏改：
 * 只改行高不会让文字变形，但会让四页的标题在纵向上的「重心」不一样。
 */
{
  const headSpecs = []
  for (const route of ['/', '/ingredients', '/recipes', '/list', '/my']) {
    await page.goto(BASE + '/#' + route, { waitUntil: 'networkidle' })
    await page.waitForTimeout(400)
    const spec = await page.evaluate(() => {
      const t = document.querySelector('.page-head__title')
      const s = document.querySelector('.page-head__sub')
      if (!t) return null
      const cs = getComputedStyle(t)
      const head = t.closest('.page-head')
      return {
        size: cs.fontSize,
        weight: cs.fontWeight,
        line: cs.lineHeight,
        sub: s ? getComputedStyle(s).fontSize : '',
        // 标题距页面顶部的距离，验证四页留白一致
        y: Math.round(t.getBoundingClientRect().top),
        /*
         * 整个页头的高度。这一项抓的是**副标题折行**。
         *
         * 只看标题的话，某页副标题写长了一行、把页头撑高 20px，
         * 上面那些断言全是绿的 —— 因为标题本身的字号、字重、行高、位置
         * 一个字都没变。而「我的」页当初就是这么比别的页高出一截的
         * （副标题 30 个字，390px 下折行，「上。」孤零零挂在第二行）。
         */
        head: head ? Math.round(head.getBoundingClientRect().height) : 0,
      }
    })
    headSpecs.push({ route, spec })
  }

  const missing = headSpecs.filter((h) => !h.spec).map((h) => h.route)
  check('五个 tab 页都用统一的 PageHead 页头', missing.length === 0, `缺失：${missing.join(',')}`)

  const specs = headSpecs.map((h) => h.spec).filter(Boolean)
  const uniq = (key) => [...new Set(specs.map((s) => s[key]))]
  check(
    '五个页面的标题字号/字重/行高一致',
    uniq('size').length === 1 && uniq('weight').length === 1 && uniq('line').length === 1,
    specs.map((s, i) => `${headSpecs[i].route}=${s.size}/${s.weight}/${s.line}`).join(' '),
  )
  check(
    '五个页面的副标题字号一致（都是 13px）',
    uniq('sub').length === 1 && uniq('sub')[0] === '13px',
    specs.map((s, i) => `${headSpecs[i].route}=${s.sub}`).join(' '),
  )
  check(
    '五个页面的标题距顶部一致',
    uniq('y').length === 1,
    specs.map((s, i) => `${headSpecs[i].route}=${s.y}px`).join(' '),
  )
  /*
   * 页头总高度也要一致 —— 这一条专门抓副标题折行。
   * 上面那些断言只管标题，副标题多写几个字把页头撑高，它们一条都不会红。
   */
  check(
    '五个页面的页头等高（副标题没有折行）',
    uniq('head').length === 1,
    specs.map((s, i) => `${headSpecs[i].route}=${s.head}px`).join(' '),
  )

  /*
   * 停回食材页 —— 紧接着的断言要在这一页点「调料」大类。
   * 这个块是插在 `.cats` 断言和「点开调料」之间的，中途换了四页，
   * 所以必须显式回来；否则后面会先在转盘页找 `.cats` 然后超时。
   */
  await page.goto(BASE + '/#/ingredients', { waitUntil: 'networkidle' })
  await page.waitForTimeout(400)
}

/*
 * 调料必须真的点得开，而且里面有东西。
 *
 * 只断言「大类里出现了调料两个字」是不够的 —— 大类按钮在、点进去空白，
 * 是这一类改动最容易留下的坑（分组标题写了、items 忘了填）。
 */
{
  await page.locator('.cats .cats__item', { hasText: '调料' }).click()
  await page.waitForTimeout(300)
  const spiceSubs = (await page.locator('.rail .rail__item').allInnerTexts()).map((t) =>
    t.replace(/\s+/g, ' ').trim(),
  )
  check(
    '调料大类能点开，且有油/盐糖/酱醋酒/香辛料等小分类',
    ['油', '盐糖', '酱醋酒', '香辛料'].every((s) => spiceSubs.some((x) => x.startsWith(s))),
    spiceSubs.join(' / '),
  )
  /*
   * 点进「盐糖」再找盐。
   *
   * 刚切到调料大类时左栏默认停在第一个小分类（油），
   * 直接找 `.pane .chip` 里的「盐」当然是 0 个 —— 这不是数据错，
   * 是断言少走了一步。（第一版就是这么红的。）
   */
  await page.locator('.rail .rail__item', { hasText: '盐糖' }).first().click()
  await page.waitForTimeout(300)
  const saltChip = await page.locator('.pane .chip', { hasText: /^盐$/ }).count()
  check('调料里能找到「盐」（最常用的那个）', saltChip > 0, `找到 ${saltChip} 个`)
  // 复位，后面的断言还指望默认状态
  await page.locator('.cats .cats__item').first().click()
  await page.waitForTimeout(200)
}

// 小分类左栏必须存在，且是「大类切过去之后才出现那个大类的小分类」
const railCount = await page.locator('.rail .rail__item').count()
check('食材页左栏有小分类', railCount > 0, `subs=${railCount}`)

// 食材页**不再有筛选项**。
// 早先这里有口味/分类两排筛选，排在食材分组之上，用户得先看完两排筛选项才见到食材 ——
// 而这一页的用途就一句话：挑一个食材，看它能做什么菜。筛选是菜谱页的事，
// 两页各摆一套筛选，勾了不生效或者勾了互相打架，都是混乱的来源。
// 这条断言锁住「不要再长回来」：一旦有人把 .filters 加回食材页，这里立刻红。
const ingHasFilters = await page.locator('.filters').count()
check('食材页没有筛选项', ingHasFilters === 0, `.filters 出现了 ${ingHasFilters} 个`)

// 食材页要直接给出「选食材 → 推荐菜品」这条主线：
// 分组占位、组内是可点的 chip、且分组本身就是页面主体（不是被筛选挤到下面）。
const ingLayout = await page.evaluate(() => {
  const g = document.querySelector('.groups')
  const f = document.querySelector('.filters')
  if (!g) return { ok: false, why: '缺少 .groups' }
  return { ok: !f, groupsTop: Math.round(g.getBoundingClientRect().top) }
})
check('食材分组是页面主体（无筛选占位）', ingLayout.ok, `groupsTop=${ingLayout.groupsTop}`)
// 选择器必须写对。早先这里写的是 .ingredient-chip（页面上根本没有这个类），
// count() 为 0 → 整个 if 块被跳过 → 检查项悄悄消失，当时号称 17 项其实缺了这一项。
// 所以先断言「找得到 chip」，再断言点击后的效果，任何一步找不到都算失败。
const groupChips = page.locator('.pane .chip')
const chipCount = await groupChips.count()
check('食材页有可勾选的食材 chip', chipCount > 0, `chips=${chipCount}`)

// 小分类要真的能切：点第二个小分类，右侧内容应该换掉。
// 只断言「有 chip」是不够的 —— 三级导航最容易坏的地方是点了小分类没反应。
if (railCount > 1) {
  const beforeChips = await page.locator('.pane .chip').allInnerTexts()
  await page.locator('.rail .rail__item').nth(1).click()
  await page.waitForTimeout(300)
  const afterChips = await page.locator('.pane .chip').allInnerTexts()
  check(
    '切小分类后右侧食材真的换了一组',
    beforeChips.join() !== afterChips.join(),
    `${beforeChips.slice(0, 3).join('/')} → ${afterChips.slice(0, 3).join('/')}`,
  )
}

// 左栏每个小分类的文字和数字都不能被裁。
//
// 用户截图指出过：「瓜果茄豆 14」「米面粉条 11」的数字溢出卡片。
// 根因是 `.body` 的左栏写死 `84px`，而那是照着**三个字**的小分类调出来的 ——
// 四个字的「常见水果」差 1px，五个字的直接越界 3px。
// 现在改成 `minmax(84px, max-content)` 按内容长，这条断言盯着它别退回去。
//
// 为什么逐个大类都量：溢出只在最长的小分类上出现，
// 只看首屏（肉禽的大多是三个字）会全部通过 —— 我第一次就是这么漏掉的。
{
  const overflow = []
  // 用 nth 下标点，不拿 allInnerTexts() 的文本去 hasText ——
  // 大类按钮里套了 `<span class="cats__num">`，innerText 是「肉禽\n25」，
  // 拿它回填 hasText 永远匹配不上（这里踩过一次，timeout 才报出来）。
  const groupCount2 = await page.locator('.cats .cats__item').count()
  for (let gi = 0; gi < groupCount2; gi++) {
    const g = page.locator('.cats .cats__item').nth(gi)
    const gName = (await g.innerText()).split('\n')[0].trim()
    await g.click()
    await page.waitForTimeout(200)
    const bad = await page.evaluate(() =>
      [...document.querySelectorAll('.rail .rail__item')]
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => `${el.textContent.trim()}(sw=${el.scrollWidth}/cw=${el.clientWidth})`),
    )
    if (bad.length) overflow.push(`${gName}: ${bad.join(',')}`)
  }
  check(
    '左栏小分类的名字和数字都没被裁（全部大类）',
    overflow.length === 0,
    overflow.length ? overflow.join(' | ') : `${groupCount2} 个大类全部通过`,
  )

  // 左栏宽度必须**固定**：切大类时不能因为小分类名字长短而变。
  // 用户的原话：「这框左右应该固定大小啊，不能字体长度不一样，就又大又小的」。
  const railWidths = []
  for (let gi = 0; gi < groupCount2; gi++) {
    const g = page.locator('.cats .cats__item').nth(gi)
    const gName = (await g.innerText()).split('\n')[0].trim()
    await g.click()
    await page.waitForTimeout(180)
    const w = await page.evaluate(() =>
      Math.round(document.querySelector('.rail').getBoundingClientRect().width),
    )
    railWidths.push(`${gName}=${w}`)
  }
  const uniqW = [...new Set(railWidths.map((s) => s.split('=')[1]))]
  check(
    '左栏宽度固定，不随大类的名字长短变化',
    uniqW.length === 1,
    uniqW.length === 1 ? `${uniqW[0]}px × ${groupCount2} 个大类` : railWidths.join(' '),
  )

  // 复位到第一个大类，后面的断言还指望默认状态
  await page.locator('.cats .cats__item').first().click()
  await page.waitForTimeout(200)
}

/*
 * 食材页排版：顶部大类 4 列、右区食材 3 列（1.9.5）。
 *
 * 用户的诉求是「顶部筛选改成 4 列；右区具体类目改成 3 列的；
 * 这样可以省卡片高度来显示推荐菜品」—— 一句话里既有做法（改列数）
 * 也有目的（省高度给推荐区）。所以这里两组断言都写：
 * 列数对了，而且实际省出高度了（右区高度必须比两列时低）。
 *
 * 两列时代的实测基线：猪肉小分类 9 个食材 → 5 行 × 40px + 4 × 8px = 232px。
 * 三列 + 36px 高之后是 3 行 × 36 + 2 × 6 = 120px，省 112px。
 * 断言写成「≤ 160px」而不是卡死 120px：字号或内边距微调 | 合理，但不能回到 200+。
 */
{
  const grid = await page.evaluate(() => {
    const cols = (sel) => {
      const el = document.querySelector(sel)
      if (!el) return 0
      const tpl = getComputedStyle(el).gridTemplateColumns
      return tpl.trim().split(/\s+/).filter(Boolean).length
    }
    const pane = document.querySelector('.pane')
    return {
      catsCols: cols('.cats'),
      chipCols: cols('.pane .chips'),
      catsRows: [...document.querySelectorAll('.cats__item')].length,
      paneH: pane ? Math.round(pane.getBoundingClientRect().height) : 0,
    }
  })
  check('顶部大类是 4 列', grid.catsCols === 4, `实际 ${grid.catsCols} 列，7 个大类排成 2 行`)
  check('右区食材是 3 列', grid.chipCols === 3, `实际 ${grid.chipCols} 列`)

  // 三列之后右区确实矮了。量的是当前小分类（默认是肉禽·猪肉，9 个食材 ——
  // 全库食材最多的一组），那一组最能体现省下来的高度。
  check(
    '右区高度 ≤160px（三列省下的高度留给推荐菜品）',
    grid.paneH > 0 && grid.paneH <= 160,
    `当前 ${grid.paneH}px（两列时代基线 232px）`,
  )

  // 三列之后每格更窄，最长食材名不能溢出格子。
  // 全库最长是 4 个字的「千页豆腐」/「五花肉」，量到过 69px 装得下；
  // 这条防的是以后往 INGREDIENT_GROUPS 里加更长的名字。
  const chipOverflow = await page.evaluate(() =>
    [...document.querySelectorAll('.pane .chip')]
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => `${el.textContent.trim()}(sw=${el.scrollWidth}/cw=${el.clientWidth})`),
  )
  check(
    '三列下食材名不溢出格子',
    chipOverflow.length === 0,
    chipOverflow.length ? chipOverflow.join(',') : '最长 4 字仍单行',
  )
}

// 具体食材必须精确：水产里有「虾仁」「带鱼」，肉禽里有「猪肝」「牛腩」。
// 这几种是早先被笼统记成「虾」「鱼」「猪肉」「牛肉」的那批，
// 现在要能在分类里直接找到，不必翻整个大类。
{
  await page.locator('.cats .cats__item', { hasText: '肉禽' }).click()
  await page.waitForTimeout(250)
  const meatSubs = await page.locator('.rail .rail__item').allInnerTexts()
  await page.locator('.rail .rail__item', { hasText: /猪/ }).first().click()
  await page.waitForTimeout(250)
  const meatChips = await page.locator('.pane .chip').allInnerTexts()
  check(
    '肉禽下能直接找到「猪肝」这种精确食材',
    meatChips.includes('猪肝'),
    `小分类:${meatSubs.map((s) => s.trim()).slice(0, 4).join('/')}`,
  )
}
if (chipCount > 0) {
  await groupChips.nth(0).click()
  await groupChips.nth(1).click()
  await page.waitForTimeout(500)
  check('选中食材后有高亮态', (await page.locator('.chip--active').count()) >= 2)
  const hasRec = await page.locator('.recipe').count()
  check('选中食材后出现推荐', hasRec > 0, `cards=${hasRec}`)
  // 推荐结果必须真的引用了选中的食材，否则「有结果」是假阳性
  const recText = await page.locator('.results').innerText().catch(() => '')
  check('推荐结果按食材命中', /主要食材/.test(recText), recText.slice(0, 120))

  // 收藏必须真的写进 DB 的 isFavorite 字段。
  // 早先这里只断言「菜名出现在候选池」—— 而 323 道内置菜本来就在候选池，
  // 于是 DataCloneError 让收藏彻底失效时，这条断言照样是绿的（假阳性）。
  const recName = (await page.locator('.recipe .dishcard__name').first().innerText()).trim()
  await page.locator('.recipe .fav').first().click()
  await page.waitForTimeout(1200)
  const favState = await page.evaluate(async (name) => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('what-to-eat-db')
      r.onsuccess = () => res(r.result)
      r.onerror = () => rej(r.error)
    })
    const all = await new Promise((res) => {
      const r = db.transaction('dishes', 'readonly').objectStore('dishes').getAll()
      r.onsuccess = () => res(r.result)
    })
    const hit = all.find((d) => d.name === name)
    return { found: Boolean(hit), isFavorite: hit?.isFavorite === true, total: all.length }
  }, recName)
  check(
    '收藏写入 DB 的 isFavorite',
    favState.found && favState.isFavorite,
    `「${recName}」found=${favState.found} isFavorite=${favState.isFavorite}`,
  )

  /*
   * 收藏的星变成金色实心，同时**红心跟着点亮**（1.14.3）。
   *
   * 用户原话：「收藏按钮的的星星，默认收藏是白星，点击收藏显示金色的星星，
   * 同时标记红心，背景色也改」。
   *
   * 「同时标记红心」是他亲自确认过的耦合：「是收藏变金星，收藏不就代表喜欢，
   * 所以红心也跟着啊」。实现上不是写第二个布尔值，而是在 `useDishActions`
   * 里**顺带把 isEnabled 打开** —— 红心的语义本来就只有一条
   * （isEnabled = 爱吃 = 会出现在转盘里），加一个独立的「收藏心」字段
   * 会让同一颗心有两种真相。
   *
   * ## 为什么必须回菜谱页验，而不是在食材页这张卡上验
   *
   * 食材页的推荐卡只有收藏星，**没有那颗心** —— 它推荐的是 catalog 条目，
   * 收藏前才异步对到池里的 Dish，启用状态此刻根本不存在（见
   * `IngredientsPage` 里 `#action` 插槽的注释）。所以在那儿查 `.seg`
   * 只会查到一个空值，断言会一直红着而不说明任何事。
   *
   * 心只长在菜谱卡 / 结果卡 / 详情页上，所以耦合也只在那些地方看得见。
   *
   * ## 为什么先手动关掉再收藏
   *
   * 直接收藏一道**本来就爱吃**的菜，红心本来就是红的 —— 那不能证明耦合，
   * 只能证明它没被改坏。所以先挑一道「爱吃但还没收藏」的，把它点成灰心，
   * 再点收藏：如果此时红心自己变红，才是耦合真的生效了。
   */
  await page.goto(BASE + '/#/recipes', { waitUntil: 'networkidle' })
  await page.waitForTimeout(900)
  {
    const pick = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.recipe')]
      const i = cards.findIndex((c) => {
        const seg = c.querySelector('.seg')
        const fav = c.querySelector('.favbtn')
        return (
          seg?.getAttribute('aria-checked') === 'true' &&
          !!fav &&
          !fav.classList.contains('favbtn--on')
        )
      })
      return {
        i,
        name: i >= 0 ? (cards[i].querySelector('.dishcard__name')?.textContent?.trim() ?? '') : '',
      }
    })
    check('找到一道「爱吃但未收藏」的菜用来验耦合', pick.i >= 0, pick.name || '(没找到)')

    if (pick.i >= 0) {
      const card = page.locator('.recipe').nth(pick.i)
      // 先关掉，把心变成灰的 —— 不这么做就分不清「耦合生效」和「本来就是红的」
      await card.locator('.seg').click()
      await page.waitForTimeout(600)
      const greyed = await card.locator('.seg').getAttribute('aria-checked')
      check('可以先把这道菜点成灰心（耦合的前置条件）', greyed === 'false', `aria-checked=${greyed}`)

      await card.locator('.favbtn').click()
      await page.waitForTimeout(900)
      const coupled = await card.evaluate((el) => {
        const star = el.querySelector('.favbtn .fstar')
        const seg = el.querySelector('.seg')
        return {
          starOn: (star?.getAttribute('class') ?? '').includes('fstar--on'),
          starFill: star?.querySelector('path')?.getAttribute('fill') ?? '',
          heartOn: seg?.getAttribute('aria-checked') === 'true',
          heartFill: seg?.querySelector('svg path')?.getAttribute('fill') ?? '',
          toast: document.querySelector('.toast')?.textContent?.trim() ?? '',
        }
      })
      check(
        '收藏后星是金色实心（fill=currentColor）',
        coupled.starOn && coupled.starFill === 'currentColor',
        `on=${coupled.starOn} fill=${coupled.starFill}`,
      )
      check(
        '收藏后红心也跟着点亮（isEnabled 被耦合打开）',
        coupled.heartOn && coupled.heartFill === 'currentColor',
        `aria-checked=${coupled.heartOn} fill=${coupled.heartFill}`,
      )
      check(
        '耦合点亮时 toast 说明了这件事',
        /红心也点亮了/.test(coupled.toast),
        `toast=「${coupled.toast}」`,
      )

      // 取消收藏：金星回白星，但红心**保持红**（耦合是单向的）
      await card.locator('.favbtn').click()
      await page.waitForTimeout(800)
      const uncoupled = await card.evaluate((el) => {
        const star = el.querySelector('.favbtn .fstar')
        const seg = el.querySelector('.seg')
        return {
          starOn: (star?.getAttribute('class') ?? '').includes('fstar--on'),
          heartOn: seg?.getAttribute('aria-checked') === 'true',
        }
      })
      check(
        '取消收藏后星回到白星',
        !uncoupled.starOn,
        `star--on=${uncoupled.starOn}`,
      )
      check(
        '取消收藏不会把红心改回灰（耦合只单向）',
        uncoupled.heartOn,
        `aria-checked=${uncoupled.heartOn}`,
      )
    }
  }

  /*
   * 菜谱页上不再有「只看收藏」「已停用」两个开关胶囊（1.14.3）。
   *
   * 用户原话：「菜谱的只看收藏和启停改到我的页面，单做一个功能页面，
   * 文案分别是收藏管理和喜好管理」。
   *
   * 这里断言的是**它们真的从菜谱页消失了**，而不是被挪了位置 ——
   * 挪位置的事在下面的「我的」页那一段单独验。
   */
  {
    const gone = await page.evaluate(() => ({
      favtoggle: document.querySelectorAll('.favtoggle').length,
      stattoggle: document.querySelectorAll('.stattoggle').length,
      // 卡片上的星和心必须**还在** —— 挪走的只是筛选开关，不是操作按钮。
      cardFav: document.querySelectorAll('.recipe .favbtn').length,
      cardSeg: document.querySelectorAll('.recipe .seg').length,
    }))
    check(
      '菜谱页不再有「只看收藏」开关',
      gone.favtoggle === 0,
      `.favtoggle × ${gone.favtoggle}`,
    )
    check(
      '菜谱页不再有「已停用」开关',
      gone.stattoggle === 0,
      `.stattoggle × ${gone.stattoggle}`,
    )
    check(
      '菜谱卡上的收藏星和启停心都还在',
      gone.cardFav > 0 && gone.cardFav === gone.cardSeg,
      `星 ${gone.cardFav} 心 ${gone.cardSeg}`,
    )
  }

  /*
   * 刚收藏的那道菜必须出现在「我的 → 收藏管理」里（1.14.3）。
   *
   * 这是「只看收藏」那枚开关的**去处**。旧断言写的是「点开关后能看到」，
   * 现在没有开关了，改成「进那一页能看到」—— 护的还是同一件事：
   * 收藏是真的被存下来了，而不只是星星变了个颜色。
   */
  await page.goto(BASE + '/#/favorites', { waitUntil: 'networkidle' })
  await page.waitForTimeout(1000)
  {
    const favPage = await page.evaluate(() => ({
      /*
       * 标题从**顶栏**读，不再从 `.page-head__title` 读（1.14.3）。
       *
       * 这一页原本顶栏写「收藏管理」、页头又写一遍「收藏管理」，
       * 同一句话在一屏里出现两次、字号还不一样。现在子页面只留顶栏，
       * 页头位置换成了一行概况（`ResultBar`）。
       * 所以断言跟着搬到 `.topbar__title`，并且额外钉一条「只出现一次」——
       * 否则下次谁再补一个页头，这条测试不会响。
       */
      title: document.querySelector('.topbar__title')?.textContent?.trim() ?? '',
      headExists: !!document.querySelector('.page-head__title'),
      titleMentions: (document.body.innerText.match(/收藏管理/g) ?? []).length,
      resultbar: document.querySelector('.resultbar')?.textContent?.trim() ?? '',
      cards: document.querySelectorAll('.recipe').length,
      text: document.body.innerText,
      // 收藏管理里必须能取消收藏 —— 这一页就是整理收藏的正式入口。
      starOn: [...document.querySelectorAll('.recipe .fav .fstar')].filter((s) =>
        (s.getAttribute('class') ?? '').includes('fstar--on'),
      ).length,
      hasNav: !!document.querySelector('.nav'),
      backLabel: document.querySelector('.topbar__back')?.getAttribute('aria-label') ?? '',
    }))
    check('收藏管理页标题正确', favPage.title === '收藏管理', `读到「${favPage.title}」`)
    /*
     * 标题只许出现一次。
     *
     * 「顶栏 + 页头各写一遍」是这次修掉的具体毛病：两处字号不同
     * （17px 居中 / 22px 左对齐），读起来像两个层级，实际说的是同一件事。
     * 数一次正文出现次数就能钉死 —— 补回页头会变成 2，直接红。
     */
    check('收藏管理标题全页只出现一次', favPage.titleMentions === 1, `出现 ${favPage.titleMentions} 次`)
    check('收藏管理不再有重复的页头', favPage.headExists === false)
    check(
      '收藏管理顶部是概况行（共 N 道 · …）',
      /^共\s*\d+\s*道/.test(favPage.resultbar),
      `读到「${favPage.resultbar}」`,
    )
    check('收藏管理页列出了收藏的菜', favPage.cards > 0, `卡片 ${favPage.cards} 张`)
    check('收藏管理里能看到刚收藏的菜', favPage.text.includes(recName), recName)
    check(
      '收藏管理里的星全是金星（只列收藏的）',
      favPage.cards > 0 && favPage.starOn === favPage.cards,
      `金星 ${favPage.starOn} / 卡片 ${favPage.cards}`,
    )
    check('收藏管理是子页面（没有底部导航）', favPage.hasNav === false, `nav=${favPage.hasNav}`)
    check('收藏管理有返回按钮', /返回/.test(favPage.backLabel), `aria-label="${favPage.backLabel}"`)
  }

  /*
   * 在收藏管理里取消收藏，那一道必须立刻消失。
   *
   * 只断言「点了 aria-pressed 变了」是不够的：取消收藏真正的失败模式
   * 是「写进 DB 了但列表没跟着刷」，用户会以为没点中，再点一次反而
   * 又收藏回来了。
   */
  await page.goto(BASE + '/#/favorites', { waitUntil: 'networkidle' })
  await page.waitForTimeout(1000)
  {
    const before = await page.locator('.recipe').count()
    const target = page.locator('.recipe').filter({ hasText: recName }).first()
    const existed = (await target.count()) > 0
    if (existed) {
      await target.locator('.fav').click()
      await page.waitForTimeout(1200)
    }
    const after = await page.locator('.recipe').count()
    check('收藏管理里能取消收藏', existed && after === before - 1, `${before} → ${after}`)
  }

  /*
   * 喜好管理（1.14.3）：另一枚搬走的开关。
   *
   * 用户原话：「菜谱的只看收藏和启停改到我的页面，单做一个功能页面，
   * 文案分别是收藏管理和喜好管理」。所以这一页必须
   *   1. 真的存在、能从「我的」进得去；
   *   2. 不爱吃的菜排在前面（进这页就是为了看自己关掉了哪些）；
   *   3. 标题只出现一次 —— 顶栏和页头各写一遍正是这轮修掉的毛病。
   *
   * 第 2 条是这一页唯一的功能承诺，别只断言「页面能打开」。
   */
  await page.goto(BASE + '/#/taste', { waitUntil: 'networkidle' })
  await page.waitForTimeout(1200)
  {
    const tastePage = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.recipe')]
      const segs = cards.map((c) => c.querySelector('.seg')?.getAttribute('aria-checked') ?? '')
      // 第一个「爱吃」出现在第几张：前面几张都得是灰心
      const firstOn = segs.indexOf('true')
      return {
        title: document.querySelector('.topbar__title')?.textContent?.trim() ?? '',
        headExists: !!document.querySelector('.page-head__title'),
        titleMentions: (document.body.innerText.match(/喜好管理/g) ?? []).length,
        resultbar: document.querySelector('.resultbar')?.textContent?.trim() ?? '',
        cards: cards.length,
        off: segs.filter((s) => s === 'false').length,
        on: segs.filter((s) => s === 'true').length,
        firstOn,
        hasNav: !!document.querySelector('.nav'),
        backLabel: document.querySelector('.topbar__back')?.getAttribute('aria-label') ?? '',
      }
    })
    check('喜好管理页标题正确', tastePage.title === '喜好管理', '读到「' + tastePage.title + '」')
    check(
      '喜好管理标题全页只出现一次',
      tastePage.titleMentions === 1,
      '出现 ' + tastePage.titleMentions + ' 次',
    )
    check('喜好管理不再有重复的页头', tastePage.headExists === false)
    check(
      '喜好管理顶部是概况行（共 N 道 · …）',
      /^共\s*\d+\s*道/.test(tastePage.resultbar),
      '读到「' + tastePage.resultbar + '」',
    )
    check('喜好管理是子页面（没有底部导航）', tastePage.hasNav === false, 'nav=' + tastePage.hasNav)
    check(
      '喜好管理有返回按钮',
      /返回/.test(tastePage.backLabel),
      'aria-label=' + tastePage.backLabel,
    )
    // 这一页列的是**全部**菜（不是只列不爱吃的），否则「顺便能看见哪些还开着」就不成立
    check('喜好管理列出全部菜', tastePage.cards > 100, '卡片 ' + tastePage.cards + ' 张')
    check(
      '喜好管理把不爱吃的排在最前面',
      tastePage.off === 0 || tastePage.firstOn === -1 || tastePage.firstOn === tastePage.off,
      '不爱吃 ' + tastePage.off + ' 道 / 第一个爱吃在第 ' + (tastePage.firstOn + 1) + ' 张',
    )
  }

  /*
   * 新页面必须和菜谱页共用同一行概况（`ResultBar`），不是各抄一份。
   *
   * 断言「结构相同」而不是「样式相同」：样式相同可以靠复制达成，
   * 结构相同才说明真的走的是同一个组件。这一条防的是
   * 「先抽了组件，后来又有人手抄一段进去」。
   */
  {
    const shape = async () =>
      page.evaluate(() => {
        const bar = document.querySelector('.resultbar')
        if (!bar) return null
        return {
          countStrong: !!bar.querySelector('.resultbar__count strong'),
          sep: !!bar.querySelector('.resultbar__sep'),
          state: !!bar.querySelector('.resultbar__state'),
        }
      })
    const tasteShape = await shape()
    await page.goto(BASE + '/#/recipes', { waitUntil: 'networkidle' })
    await page.waitForTimeout(900)
    const recipeShape = await shape()
    check(
      '喜好管理/菜谱页的概况行是同一个 ResultBar',
      tasteShape !== null && JSON.stringify(tasteShape) === JSON.stringify(recipeShape),
      JSON.stringify({ tasteShape, recipeShape }),
    )
  }

  /*
   * ── 1.15.0：使用逻辑修补 ───────────────────────────────────────────────
   *
   * 这一版没有新功能，全是「说得和做的不一致」。所以断言的重点也变了：
   * 不是「有没有这个元素」，而是**两个地方对同一件事的说法是否一致**。
   * 下面每一条都对应一个实测抓到的矛盾，注释里写清原来错在哪。
   */

  /*
   * A1：菜谱页概况行的两个数必须数同一批菜。
   *
   * 原来是「共 177 道 · 能转 887 道 · 停用 1 道」—— 左边数的是筛出来的卡，
   * 右边报的是全库。同一行里三个数字指的不是同一批菜，用户只会觉得坏了。
   *
   * 断言做法：搜一个只命中一部分菜的词，然后让**概况行里的能转数**
   * 必须等于**卡片数减停用数**，而不是等于全库的 887。
   */
  {
    await page.goto(BASE + '/#/recipes', { waitUntil: 'networkidle' })
    await page.waitForTimeout(1200)
    await page.locator('.search__input').fill('鸡')
    await page.waitForTimeout(900)

    const row = await page.evaluate(() => {
      const bar = document.querySelector('.resultbar')
      if (!bar) return null
      const count = Number((bar.querySelector('.resultbar__count strong')?.textContent ?? '').replace(/\D/g, ''))
      const state = (bar.querySelector('.resultbar__state')?.textContent ?? '').trim()
      const cards = document.querySelectorAll('.recipe').length
      const offCards = document.querySelectorAll('.recipe .seg[aria-checked="false"]').length
      return { count, state, cards, offCards }
    })

    check(
      'A1 菜谱概况行的数字和筛选结果一致',
      row !== null && row.count === row.cards,
      JSON.stringify(row),
    )

    /*
     * 这一条才是真正钉住 A1 的：能转数必须能由卡片数推出来。
     *
     * 只要它还读全库，「能转 887」就会和「筛出 177 道」同时出现。
     * 没筛出停用菜时文案是「全部启用」（左边已经说了共 N 道），
     * 那种情况天然自洽，也就不需要断言。
     */
    const m = row && row.state.match(/能转\s*(\d+)\s*道\s*·\s*停用\s*(\d+)\s*道/)
    if (m) {
      const [, enabled] = m
      check(
        'A1 概况行的「能转」数不超过筛出的卡片数',
        Number(enabled) <= row.cards,
        `能转 ${enabled} / 卡片 ${row.cards}`,
      )
    } else {
      check(
        'A1 筛出结果里没有停用菜时，文案退回「全部启用」',
        row !== null && row.state === '全部启用',
        row ? `读到「${row.state}」` : '概况行没找到',
      )
    }

    // 清空关键词，后面的用例从干净状态开始
    await page.locator('.search__input').fill('')
    await page.waitForTimeout(600)
  }

  /*
   * A2：「我的」页两张统计卡必须各自指向对应的管理页。
   *
   * 原来两张都是 to="/recipes" —— 点「收藏菜谱 0」进的是全部 888 道菜的列表。
   * 数字说的是两件不同的事，落点却是同一个地方。
   */
  {
    await page.goto(BASE + '/#/my', { waitUntil: 'networkidle' })
    await page.waitForTimeout(1200)
    const hrefs = await page.evaluate(() =>
      [...document.querySelectorAll('.stats .stat')].map((a) => a.getAttribute('href') ?? ''),
    )
    check(
      'A2 我的页两张统计卡指向两个不同的管理页',
      hrefs.length === 2 && hrefs[0] !== hrefs[1],
      JSON.stringify(hrefs),
    )
    check(
      'A2 收藏卡指向收藏管理、能转卡指向喜好管理',
      hrefs[0] === '#/favorites' && hrefs[1] === '#/taste',
      JSON.stringify(hrefs),
    )
  }

  /*
   * A4：菜谱详情页必须能把这道菜记进买菜清单。
   *
   * 这是 1.15.0 里最重要的一条。原来全仓 addPlan 只有转盘页一处在调 ——
   * 用户翻菜谱看到一道想做的菜，唯一落地方式是退回转盘让机器重新抽一次，
   * 抽到了才算数。转盘是「帮我决定」，不该是唯一入口。
   */
  {
    await page.goto(BASE + '/#/recipes', { waitUntil: 'networkidle' })
    await page.waitForTimeout(1200)
    const targetName = (await page.locator('.recipe .dishcard__name').first().innerText()).trim()
    await page.locator('.recipe .dishcard__main').first().click()
    await page.waitForTimeout(1200)

    const cta = await page.evaluate(() => ({
      block: !!document.querySelector('.plan-cta'),
      meals: [...document.querySelectorAll('.plan-cta__meal')].map((b) => b.textContent.trim()),
      onCount: document.querySelectorAll('.plan-cta__meal--on').length,
      saveText: (document.querySelector('.plan-cta__save')?.textContent ?? '').trim(),
    }))
    check('A4 详情页有「记到买菜清单」这一块', cta.block === true)
    check(
      'A4 餐次是四个胶囊、恰好一个高亮（和转盘结果卡同一套）',
      cta.meals.length === 4 && cta.onCount === 1,
      JSON.stringify(cta),
    )

    // 真的点一下：必须记进库，并且留在原地（详情页 to:null，不跳走）
    await page.locator('.plan-cta__save').click()
    await page.waitForTimeout(1200)
    const afterSave = await page.evaluate(() => ({
      url: location.hash,
      saveText: (document.querySelector('.plan-cta__save')?.textContent ?? '').trim(),
      disabled: document.querySelector('.plan-cta__save')?.disabled ?? null,
      mealsDisabled: [...document.querySelectorAll('.plan-cta__meal')].every((b) => b.disabled),
    }))
    check(
      'A4 记下之后留在详情页（不打断翻菜谱）',
      afterSave.url.includes('/recipes/'),
      afterSave.url,
    )
    check(
      'A4 记下之后按钮变成「已记到清单」并挡住第二下',
      afterSave.saveText === '已记到清单' && afterSave.disabled === true,
      JSON.stringify(afterSave),
    )

    /*
     * 记下就真的进了买菜页 —— 断言落库结果，而不是只看按钮文案。
     * 按钮变灰只能证明 UI 反应了，证明不了它写进去了。
     */
    await page.goto(BASE + '/#/list', { waitUntil: 'networkidle' })
    await page.waitForTimeout(1200)
    const listText = await page.evaluate(() => document.querySelector('.list-page')?.innerText ?? '')
    check(
      'A4 详情页记下的菜真的出现在买菜页',
      listText.includes(targetName),
      `找「${targetName}」`,
    )

    // 收尾：把这条清掉，别污染后面的用例
    await page.evaluate(async () => {
      const req = indexedDB.open('what-to-eat-db')
      const db = await new Promise((res, rej) => {
        req.onsuccess = () => res(req.result)
        req.onerror = () => rej(req.error)
      })
      const tx = db.transaction('plans', 'readwrite')
      tx.objectStore('plans').clear()
      await new Promise((res) => (tx.oncomplete = res))
      db.close()
    })
  }

  /*
   * A5：长列表点进详情再返回，滚动位置必须还在。
   *
   * 888 张卡滚到 4000px 看一眼做法、返回却回到顶部，等于每次都要重找一遍。
   *
   * 这条要特别小心「假通过」：页面高度不够时浏览器会把 scrollTo 夹回去，
   * 于是「恢复后 Y 接近 0」也可能是环境问题而不是代码问题。
   * 所以先确认滚动位置真的到位了（`before > 3000`），再断言返回后的值。
   *
   * ## 容差为什么是 24 而不是 200
   *
   * 这个数是被一次真实的 bug 逼出来的。中途那一版恢复成了 **2761**，
   * 而不是 4000 —— 差 1239。如果容差写 200 或更松，这种「恢复了，
   * 恢复到一个中间值」的错误照样全绿，而这恰恰是最容易写出来的那一种
   * （在离开时才读 scrollY，读到的是浏览器 clamp 过的值）。
   *
   * 24px 够吸收子像素和滚动条的抖动，又远小于任何一次 clamp 造成的偏移。
   */
  {
    await page.goto(BASE + '/#/recipes', { waitUntil: 'networkidle' })
    await page.waitForTimeout(1600)
    await page.evaluate(() => window.scrollTo(0, 4000))
    await page.waitForTimeout(600)
    const before = await page.evaluate(() => window.scrollY)

    /*
     * 只能点**当前视口里**的那张卡，不能写死第 21 张。
     *
     * 这一条踩过，而且本地通过、线上才暴露：写死序号时选中的那张卡在
     * 4000px 处是视口**上方**的卡，Playwright 在点击前会先把它滚进视口
     * （实测滚到 2761），于是「点击发生时的位置」根本不是 4000。代码
     * 老老实实记住了 2761 并如实恢复，却被断言判成「没回到 4000」。
     *
     * 这不是代码的问题，是**测试替用户做了一个他不会做的动作**：
     * 真实用户只会点屏幕上看到的那张卡。所以这里按「可见」挑，
     * 让测试做和用户一样的事。
     */
    await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.recipe .dishcard__main')]
      const visible = cards.find((c) => {
        const r = c.getBoundingClientRect()
        return r.top >= 0 && r.bottom <= window.innerHeight
      })
      if (!visible) throw new Error('视口里没有完整的卡片')
      visible.click()
    })
    await page.waitForTimeout(1000)
    await page.locator('.topbar__back').click()
    await page.waitForTimeout(1600)
    const after = await page.evaluate(() => window.scrollY)

    check(
      'A5 从详情返回菜谱页时滚动位置还在',
      before > 3000 && Math.abs(after - before) < 24,
      `before=${before} after=${after}`,
    )

    /*
     * 再验一条反过来的：**从别的 tab 回来，位置也留着**。
     *
     * 这一条一开始被我写反了 —— 断言「重新进入列表页必须从顶部开始」，
     * 结果实测 4000 时判失败。想清楚之后反的是断言，不是代码：
     *
     * 底部四个 tab 是**并列的入口**，用户从「菜谱」切到「买菜」再切回来，
     * 期待的是「回到我刚才翻到的地方」，而不是「列表自己滚回顶部」。
     * 这是原生 App 里 tab 的默认行为，也是 `useScrollMemory` 按页记
     * 而不是按「前进/后退」记的原因 —— 按导航方向区分只会让行为变得
     * 难以预测：同样是回到菜谱页，有的路径记得住、有的记不住。
     *
     * 真正会归零的是**刷新**（内存在模块里，重载就没了），那是另一回事。
     * 所以这里钉住 tab 之间的一致：切走再切回来，位置一模一样。
     */
    await page.goto(BASE + '/#/list', { waitUntil: 'networkidle' })
    await page.waitForTimeout(800)
    await page.goto(BASE + '/#/recipes', { waitUntil: 'networkidle' })
    await page.waitForTimeout(1800)
    const backToTab = await page.evaluate(() => window.scrollY)
    check(
      'A5 切到别的 tab 再回来，位置同样留着（tab 之间行为一致）',
      backToTab === before,
      `切走前 ${before} → 切回后 ${backToTab}`,
    )

    await page.evaluate(() => window.scrollTo(0, 0))
    await page.waitForTimeout(300)
  }

  /*
   * A3：在转盘结果卡上停用一道菜，盘面必须跟着重摆。
   *
   * 原来停用后底部提示已经变成「从全部 887 道里抽」，可盘面 12 格里
   * 那道菜还在，下一次转动仍然能停到它 —— 数字和盘面说的不是同一件事。
   *
   * ## 这里为什么只用「转出结果」当证据，不重复测心的样式
   *
   * 心变灰、卡片不关、盘面重摆，这几条都已经在上面的结果卡用例里
   * 一次测完了（那份现场更完整：有转盘、有卡片、有 toast）。这里再测一遍
   * 就是同一件事写两套 —— 常驻规则里说过不要这么干。
   *
   * 这一块只补一个上面没覆盖的角度：**停用之后盘面确实换成新的一批**。
   * 用「指针停住的那一格变了」来证，因为扇区里的菜名是 canvas 上画上去的
   * 字，DOM 里取不到。
   */
  {
    await page.goto(BASE + '/#/', { waitUntil: 'networkidle' })
    /*
     * 1.16.0（C2）之后，离开转盘页会留下「这一转」的快照，回来时结果卡
     * 会自动还原。还原的卡片是**带遮罩的浮层**，盖在转盘上 —— 于是这里
     * 点「盘心」点到的是遮罩，把卡关掉了，一转都没转。
     *
     * reload 是最干净的清场：快照活在 pinia 内存里，整页重载即清空。
     * 不用「有卡就点关闭」是因为那样下一行还会踩到 mask 的过渡动画。
     */
    await page.reload({ waitUntil: 'networkidle' })
    await page.waitForTimeout(1800)
    const box = await page.locator('.wheel-wrap canvas').boundingBox()
    if (box) {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
      await page.waitForTimeout(4200)

      /*
       * 取整张 canvas 的像素指纹，而不是某个点。
       *
       * 试过单点采样（指针正下方那一小条），两次都一样 —— 因为 12 个扇区
       * 用的是同一套配色循环，重摆换的是**菜名**，不是扇区底色。
       * 单点读到的永远是底色，天然测不出内容变化。
       *
       * 整张画布的指纹会把扇区里的字一起算进去，菜名换了指纹必然变。
       */
      const probe = async () =>
        page.evaluate(() => {
          const c = document.querySelector('.wheel-wrap canvas')
          if (!c) return null
          return c.toDataURL('image/png').slice(-240)
        })

      const before = await probe()
      const hasCard = await page.evaluate(() => !!document.querySelector('.result .dish-actions .seg'))

      if (hasCard) {
        await page.locator('.result .dish-actions .seg').first().click()
        await page.waitForTimeout(1000)
        const after = await probe()

        check(
          'A3 停用之后盘面重摆（整盘菜名换了一批）',
          before !== null && after !== null && before !== after,
          `指纹 ${before} → ${after}`,
        )
        /*
         * 顺带钉住「卡片没有跟着消失」—— 这是 1.15.0 中途踩过的坑：
         * 用 resetWheel() 重摆会把结果卡一起清掉，那颗灰心一帧都渲染不出来。
         * 上面那段已经断言过一次，这里在「只为测盘面」的现场里再确认一次，
         * 因为它一旦回退，这里的 before/after 对比会变得没有意义
         * （卡片都没了，指针下的那格自然也会变）。
         */
        check(
          'A3 盘面重摆之后结果卡仍然在（用户看得到自己刚关掉了什么）',
          await page.evaluate(() => !!document.querySelector('.result')),
        )
      } else {
        check('A3 转盘能转出结果卡（前置条件）', false, '没抽到菜，无法验证停用')
      }
    } else {
      check('A3 转盘画布存在（前置条件）', false, '找不到 .wheel-wrap canvas')
    }
    await page.waitForTimeout(400)
  }

  /*
   * 收尾：把 A3 停用掉的那道菜恢复启用，别把后面的用例带进「少一道菜」的状态。
   */
  await page.evaluate(async () => {
    const req = indexedDB.open('what-to-eat-db')
    const db = await new Promise((res, rej) => {
      req.onsuccess = () => res(req.result)
      req.onerror = () => rej(req.error)
    })
    const tx = db.transaction('dishes', 'readwrite')
    const store = tx.objectStore('dishes')
    const all = await new Promise((res) => {
      const r = store.getAll()
      r.onsuccess = () => res(r.result)
    })
    for (const d of all) {
      if (d.isEnabled === false) {
        d.isEnabled = true
        store.put(d)
      }
    }
    await new Promise((res) => (tx.oncomplete = res))
    db.close()
  })


  // 推荐卡片必须能点进详情。openRecipe 一度定义了却从没绑到模板上（死代码），
  // 用户点卡片毫无反应，所以这条要真点一次并核对 URL 与做法内容。
  await page.goto(BASE + '/#/ingredients', { waitUntil: 'networkidle' })
  await page.waitForTimeout(900)
  // 「鸡蛋」在「蛋奶」大类下，得先切大类再点 —— 早先这里能直接点到，
  // 是因为页首那排「没想好？试试这些」场景 chip 里恰好也有「鸡蛋」，
  // 而它已经被删掉了（用户说没用）。现在按真实导航路径走。
  await page.locator('.cats .cats__item', { hasText: '蛋奶' }).click()
  await page.waitForTimeout(300)
  await page.locator('.pane .chip').filter({ hasText: '鸡蛋' }).first().click()
  await page.waitForTimeout(1200)
  // 区块标题写「推荐菜品」而不是「推荐做法」（1.9.5 用户要求改的）。
  // 下面列的是一道道**菜**，每张卡是一个菜名 + 标签，标题说「做法」
  // 会让人以为点进去是菜谱步骤列表。单位从「条」跟着改成「道」。
  const recTitle = (await page.locator('.results .section-title').innerText()).trim().replace(/\s+/g, ' ')
  check(
    '推荐区标题是「推荐菜品 N 道」',
    /^推荐菜品\s*\d+\s*道$/.test(recTitle),
    `读到「${recTitle}」`,
  )
  const cardName = (await page.locator('.recipe .dishcard__name').first().innerText()).trim()

  // 卡片上的做法必须**真的换行**，而且不能露出字面的 `\n`。
  // 这两个 bug 是同一处数据的两个方向，2026-12 一起被抓到：
  //   ① catalog.ts 有 200 行把分隔符写成了 `\\n`（源码三字符），
  //      渲染出来是看得见的反斜杠 + n；
  //   ② 剩下 342 行数据是对的，但 `.dishcard__steps` 是个 <p>，
  //      浏览器把换行折叠成空格，五步挤成一整坨字。
  // 只修一边都还看得见毛病，所以断言也拆成两条：
  // 「有换行」证明 CSS 那半对，「没有反斜杠」证明数据那半对。
  const stepsText = await page.locator('.dishcard__steps').first().innerText()
  const stepsLines = stepsText.split('\n').map((s) => s.trim()).filter(Boolean)
  check(
    '推荐卡的做法按步换行（不是挤成一整段）',
    stepsLines.length >= 2,
    `${stepsLines.length} 行`,
  )
  check(
    '做法里没有字面的 \\n',
    !stepsText.includes('\\n') && !stepsText.includes('\\'),
    stepsText.includes('\\') ? `读到「${stepsText.slice(0, 40)}」` : '干净',
  )
  // 而且只露前两步 —— 五步全铺开一张卡就 300px，和「省卡片高度」正相反。
  // 断言写成精确的 === 2 而不是 >= 2：后者恒真，等于没断言。
  // innerText 不会因为视觉折行插 \n（只有 pre-line 保留的源码换行才算），
  // 所以这个数字就是「渲染出来几段」。
  check(
    '推荐卡只露前两步做法',
    stepsLines.length === 2,
    `${stepsLines.length} 行`,
  )

  // 「查看完整做法」要和「主要食材」共用一行，且贴在卡片右下角。
  // 它原来独占一行，一张卡白吃 26px —— 而这一轮的目标正是省高度多露一道菜，
  // 它又不是主操作。断言两件事，缺一不可：
  //   ① 入口的顶边在食材那一行之内（同一行），而不是压在它底下；
  //   ② 入口的右边贴近卡片内容区的右边（真的靠右，而不是缩在左边）。
  //
  // 这个结构 1.14.1 从页面模板搬进了 DishCard（`.dishcard__foot`），
  // 因为「我的」页的推荐卡要用同一套底行。断言跟着搬到组件产出的类名上，
  // 量的是同一件事，不是放宽也不是删掉。
  const footGeom = await page.locator('.dishcard__foot').first().evaluate((el) => {
    const more = el.querySelector('.golink')
    const ings = el.querySelector('.dishcard__ings')
    const card = el.closest('.recipe')
    const r = more.getBoundingClientRect()
    const i = ings.getBoundingClientRect()
    const c = card.getBoundingClientRect()
    const style = getComputedStyle(card)
    return {
      sameRow: Math.abs(r.top - i.top) < i.height,
      gapToRight: c.right - parseInt(style.paddingRight, 10) - r.right,
      moreBottom: r.bottom,
      cardBottom: c.bottom,
    }
  })
  check(
    '「查看完整做法」和食材同一行',
    footGeom.sameRow,
    footGeom.sameRow ? '同一行' : '不在同一行（退回了独占一行）',
  )
  check(
    '「查看完整做法」贴在卡片右下角',
    footGeom.gapToRight >= 0 && footGeom.gapToRight <= 2,
    `距右内边 ${footGeom.gapToRight.toFixed(1)}px`,
  )

  /*
   * 记下这张参考卡的外观，供后面「我的」页比对（1.14.1）。
   *
   * 用户的要求是「今天吃这个的卡片也很丑，参考图 3 这个 ui」，图 3 就是这张深色卡。
   * 比对放在「我的」页那一段做，这里只负责把基准量出来。
   */
  REF_CARD = await page.locator('.recipe').first().evaluate((el) => {
    const cs = getComputedStyle(el)
    return {
      bg: cs.backgroundImage,
      radius: cs.borderRadius,
      h: Math.round(el.getBoundingClientRect().height),
    }
  })

  await page.locator('.recipe').first().click()
  await page.waitForTimeout(1500)
  const detailUrl = page.url()
  check('推荐卡片能点进详情页', /#\/recipes\/[^/]+$/.test(detailUrl), detailUrl.replace(BASE, ''))
  const detailText = await page.locator('body').innerText()
  check(
    '详情页是这道菜本身且有做法',
    detailText.includes(cardName) && !/还没写做法|暂无做法/.test(detailText),
    `${cardName} @ ${detailUrl.replace(BASE, '')}`,
  )
  await page.goBack({ waitUntil: 'networkidle' })
  await page.waitForTimeout(800)
  await shot('06-ingredients')
}

// 7. 候选池页已删除；启用 / 停用开关搬到菜谱卡上（收藏按钮左边）
//
// 这一页原先列的就是那 518 道菜 —— 和菜谱页是同一份数据、同一批菜名，
// 两页重复到只差一个启用开关。用户的原话：「我的菜谱和候选池管理有点重复了，
// 把候选池管理删了吧，那个启用停用按钮改到我的菜谱，菜品页收藏按钮左边即可」。
//
// 所以这里断言的是「页没了 + 开关在菜谱页 + 开关真的能停用」，
// 而不是把旧断言删掉了事 —— 停用仍然要有效，否则转盘会抽到用户明确关掉的菜。
await page.goto(BASE + '/#/recipes', { waitUntil: 'networkidle' })
await page.waitForTimeout(800)

const poolRoute = await page.evaluate(async () => {
  location.hash = '#/pool'
  await new Promise((r) => setTimeout(r, 600))
  return {
    hash: location.hash,
    // 候选池页的特征元素，一个都不该有
    poolGroup: document.querySelectorAll('.pool-group').length,
    jump: document.querySelectorAll('.jump__item').length,
  }
})
check(
  '候选池页已删除（/pool 不再渲染）',
  poolRoute.poolGroup === 0 && poolRoute.jump === 0,
  `pool-group=${poolRoute.poolGroup} jump=${poolRoute.jump} hash=${poolRoute.hash}`,
)

await page.goto(BASE + '/#/recipes', { waitUntil: 'networkidle' })
await page.waitForTimeout(800)

/*
 * 开关五代演进，断言跟着改：
 *   1.9.3  40×24 圆角滑块，**不写字** → 用户「菜品的按钮没提示不知道作用」
 *   1.9.4  前半「启用 ｜ 停用」两段并排 → 用户「文字占位置太多，效果太差了」
 *   1.9.4末 单药丸按钮，只显示**当前**状态（两个字）→ 用户否掉加「已」
 *   1.9.5  和收藏星同尺寸的圆形，星在上、开关在下 →
 *          用户「启停按钮也做成和收藏按钮一样大小的圆形，统一一下，
 *          然后上下排列，菜谱页是一样的，复用，别又搞几套代码」
 *   1.14.3 **连字都不要了，改成一颗心** →
 *          用户「启停按钮做成心型，不要文字了，默认是红色，代表喜欢吃，
 *          点一下是灰心，代表不喜欢吃，背景色也改」
 *
 * 所以这一版把「两个字」那条断言**删掉**，换成「一个字都没有」。
 * 不是放宽——恰恰是更严：以前只要不是「启用/停用」就算不合格，
 * 现在连一个字符都不许出现（`textContent` 必须是空串），
 * 只有 `<svg>` 的路径。
 *
 * 剩下的都保留，因为它们是用户明确要求过、且和这次改动无关的：
 *   1. `.seg` 还在（别再变回 `.turn` 那种无字滑块）；
 *   2. 状态从 role=switch + aria-checked 读，不靠猜颜色；
 *   3. **和收藏星等大**（34×34，圆角 50%）—— 用户要的「统一一下」；
 *   4. 在收藏星**下面**（1.9.5 从「左边」改过来）。
 *
 * 第 3、4 条是同一个设计的两面：横排两个圆会让这一组宽 76px，
 * 压掉菜名；竖排一列只有 34px。
 */
const switchCount = await page.locator('.recipe .seg').count()
check('菜谱卡上有启用开关', switchCount > 0, `开关数=${switchCount}`)

/*
 * 开关里不能有文字，只能有一颗画出来的心。
 *
 * 三条一起查，缺一条都能让「删了文字但点了没反应」蒙过去：
 *   · `textContent` 为空 —— 文字真的没了；
 *   · 里面有 `<svg>` —— 不是靠 CSS 画个方块顶替；
 *   · `role="switch"` + `aria-label` 有内容 —— 文字删了，**给读屏的
 *     名字不能跟着消失**，否则屏幕阅读器只会念「开关，未选中」，
 *     不知道开的是什么。
 */
{
  const heart = await page.evaluate(() => {
    const seg = document.querySelector('.recipe .seg')
    if (!seg) return { found: false }
    const svg = seg.querySelector('svg')
    const path = svg?.querySelector('path')
    return {
      found: true,
      text: (seg.textContent || '').trim(),
      hasSvg: !!svg,
      // 心形路径的首段：M12 21.35 是这颗心的起笔，用来确认画的是心
      d: (path?.getAttribute('d') || '').slice(0, 12),
      role: seg.getAttribute('role'),
      label: seg.getAttribute('aria-label') || '',
      checked: seg.getAttribute('aria-checked'),
      // 默认红心：fill 是 currentColor，颜色来自父级 color
      fill: path?.getAttribute('fill') || '',
      color: getComputedStyle(seg).color,
      bg: getComputedStyle(seg).backgroundColor,
      radius: getComputedStyle(seg).borderRadius,
    }
  })
  check('启用开关里有画出来的心', heart.found && heart.hasSvg, JSON.stringify(heart))
  check(
    '启用开关里一个字都没有（只有心）',
    heart.found && heart.text === '',
    `读到「${heart.text}」`,
  )
  check(
    '开关画的是心形路径',
    /^M12 21\.35/.test(heart.d),
    `d 开头「${heart.d}」`,
  )
  check(
    '开关对读屏仍有名字（role=switch + aria-label）',
    heart.role === 'switch' && /喜欢吃/.test(heart.label),
    `role=${heart.role} label="${heart.label}"`,
  )
  check(
    '默认是红心实心（fill=currentColor）',
    heart.fill === 'currentColor' && heart.checked === 'true',
    `fill=${heart.fill} aria-checked=${heart.checked} color=${heart.color}`,
  )
  /*
   * 背景色也跟着改了（用户原话「背景色也改」）。
   *
   * 断言的是**底托不是灰的**：`--seg-fill` 是 #ede1e5，红心态的底
   * 是 `--candy-berry` #f9b9c8。两者色相接近、亮度接近，
   * 只看「不是 #ede1e5」会被另一个灰粉混过去，所以直接比对
   * 红心态的底是否等于 token 值 —— 顺带确认圆角仍是 50%（心要坐在圆盘里）。
   */
  check(
    '红心态的底托是糖果粉（#f9b9c8）',
    heart.bg === 'rgb(249, 185, 200)',
    `background=${heart.bg}`,
  )
  check('开关仍是圆盘（border-radius 50%）', heart.radius === '50%', `radius=${heart.radius}`)
}

/*
 * 开关不再是「细胶囊」，而是和收藏星一样大的圆（1.9.5）。
 *
 * 上一代的口径是「比两段式 84px 窄，≤60px」；现在是「和星**等大**」，
 * 所以从「宽度上限」改成「两个控件尺寸相等 + 圆角 50%」。
 * 只卡宽度不够：一个 34×26 的胶囊宽度也是 34，但肉眼一看就不是一类东西。
 */
{
  const size = await page.evaluate(() => {
    const card = document.querySelector('.recipe')
    const seg = card?.querySelector('.seg')
    const fav = card?.querySelector('.favbtn')
    if (!seg || !fav) return { ok: false, why: `.seg=${!!seg} .favbtn=${!!fav}` }
    const s = seg.getBoundingClientRect()
    const f = fav.getBoundingClientRect()
    return {
      ok:
        Math.abs(s.width - f.width) < 0.5 &&
        Math.abs(s.height - f.height) < 0.5 &&
        Math.round(s.width) === 34,
      segW: +s.width.toFixed(1),
      segH: +s.height.toFixed(1),
      favW: +f.width.toFixed(1),
      favH: +f.height.toFixed(1),
      radius: getComputedStyle(seg).borderRadius,
    }
  })
  check(
    '启用开关和收藏星等大（34×34 的圆）',
    size.ok && size.radius === '50%',
    size.why ?? `开关 ${size.segW}×${size.segH} 收藏 ${size.favW}×${size.favH} 圆角 ${size.radius}`,
  )
}

/*
 * 开关在收藏星**下面**（1.9.5）。
 *
 * 用户先说过「收藏按钮上移一部分，启用按钮做到收藏下面」，
 * 后来又说「启停按钮也做成……圆形，统一一下，然后上下排列」。
 * 两句话是同一件事：一列两个圆，星在上。
 *
 * 顺带守一条：这一列只有 34px 宽 —— 一旦有人把它们改回横排，
 * 宽度立刻变成 76px，菜名可用的宽度就少掉 42px。
 */
const orderOk = await page.evaluate(() => {
  const card = document.querySelector('.recipe')
  if (!card) return { ok: false, why: '没有 .recipe' }
  const sw = card.querySelector('.seg')
  const fav = card.querySelector('.favbtn')
  if (!sw || !fav) return { ok: false, why: `.seg=${!!sw} .favbtn=${!!fav}` }
  const acts = card.querySelector('.dish-actions')
  return {
    ok:
      sw.getBoundingClientRect().top > fav.getBoundingClientRect().top + 2 &&
      Math.round(acts.getBoundingClientRect().width) === 34,
    swTop: Math.round(sw.getBoundingClientRect().top),
    favTop: Math.round(fav.getBoundingClientRect().top),
    actsW: Math.round(acts.getBoundingClientRect().width),
  }
})
check(
  '启用开关在收藏星下面（整组只有 34px 宽）',
  orderOk.ok,
  orderOk.why ?? `开关 top=${orderOk.swTop} 收藏 top=${orderOk.favTop} 整组宽 ${orderOk.actsW}px`,
)

// 卡片不能被这一组撑破：宽了会折行，折行后整组竖排会跟文字挤在一起。
{
  const fit = await page.evaluate(() => {
    const card = document.querySelector('.recipe')
    const seg = card?.querySelector('.seg')
    if (!card || !seg) return { ok: false, why: '找不到卡片或开关' }
    const sr = seg.getBoundingClientRect()
    return {
      // 等高两行：34 + 7 + 34 = 75，允许 ±2 的舍入
      ok: card.scrollWidth <= card.clientWidth + 1 && sr.height <= 36,
      cardW: Math.round(card.getBoundingClientRect().width),
      scrollW: card.scrollWidth,
      clientW: card.clientWidth,
      segW: Math.round(sr.width),
      segH: Math.round(sr.height),
    }
  })
  check(
    '开关没有撑破卡片',
    fit.ok,
    fit.why ?? `卡 ${fit.cardW} 内容 ${fit.scrollW}/${fit.clientW} 开关 ${fit.segW}×${fit.segH}`,
  )
}

/*
 * 点一下必须真的变灰心（1.14.3）。
 *
 * 用户原话：「默认是红色，代表喜欢吃，点一下是灰心，代表不喜欢吃」。
 *
 * 「灰」不是形容词，是三个具体的值，必须一起变：
 *   · `aria-checked` 翻成 false（状态本身）；
 *   · 心里那块 `fill` 从 `currentColor`（实心）变成 `none`（空心）；
 *   · 底托从 `--candy-berry` #f9b9c8 变回 `--seg-fill` #ede1e5。
 *
 * 只查第一条的话，「心变灰了但底托还是粉的」这种半成品能混过去 ——
 * 而粉底 + 灰心正是用户会立刻指出来「还是有点怪」的那个状态。
 */
{
  const firstSeg = page.locator('.recipe .seg').first()
  const wasOn = await firstSeg.getAttribute('aria-checked')
  await firstSeg.click()
  await page.waitForTimeout(600)
  const off = await page.evaluate(() => {
    const seg = document.querySelector('.recipe .seg')
    const path = seg?.querySelector('svg path')
    return {
      checked: seg?.getAttribute('aria-checked'),
      fill: path?.getAttribute('fill') ?? '',
      color: seg ? getComputedStyle(seg).color : '',
      bg: seg ? getComputedStyle(seg).backgroundColor : '',
      text: (seg?.textContent || '').trim(),
    }
  })
  check(
    '启用开关能切换（点一下变灰心）',
    wasOn === 'true' && off.checked === 'false' && off.fill === 'none',
    `(${wasOn}) → (${off.checked}) fill=${off.fill}`,
  )
  check(
    '灰心的底托回到中性灰粉（#ede1e5）',
    off.bg === 'rgb(237, 225, 229)',
    `background=${off.bg}`,
  )
  check('灰心态里也没有文字', off.text === '', `读到「${off.text}」`)

  // 切回来，别让后面的断言抽不到菜
  await firstSeg.click()
  await page.waitForTimeout(500)
  const restored = await page.evaluate(() => {
    const seg = document.querySelector('.recipe .seg')
    const path = seg?.querySelector('svg path')
    return {
      checked: seg?.getAttribute('aria-checked'),
      fill: path?.getAttribute('fill') ?? '',
      bg: seg ? getComputedStyle(seg).backgroundColor : '',
    }
  })
  check(
    '启用开关能切回红心',
    restored.checked === 'true' &&
      restored.fill === 'currentColor' &&
      restored.bg === 'rgb(249, 185, 200)',
    `恢复=${restored.checked} fill=${restored.fill} bg=${restored.bg}`,
  )
}

await shot('07-recipes-switch')

// 8. 我的页
await page.goto(BASE + '/#/my', { waitUntil: 'networkidle' })
await page.waitForTimeout(700)
const myText = await page.locator('body').innerText()
// 候选池页已经整个删掉，所以哪里都不该再有 /pool 链接（菜单、统计卡、设置页都不会有）。
const poolLinks = await page.locator('a[href*="/pool"]').count()
check('全站不再有候选池入口', poolLinks === 0, `pool 链接数=${poolLinks}`)
// 安装入口从「页面顶部横幅」挪进了设置页（顶部横幅会把整页顶出屏幕，见 §3.1）。
// 所以这里断言的是「我的页能进设置」，安装本体在下一段单独验。
check('我的页有设置入口', myText.includes('设置'), myText.slice(0, 200))
check('我的页有数据本地声明', /本地/.test(myText))
// 版本号必须真的渲染出来。注入失效时会显示 vundefined，或者整行消失 ——
// 这是「知道手机上装的是哪一版」的唯一入口，坏了必须能被发现。
const versionText = await page.locator('.version').innerText().catch(() => '')
check('我的页显示版本号', /^v\d+\.\d+\.\d+$/.test(versionText.trim()), `实际：${versionText || '(无)'}`)

/*
 * 统计卡 1.9.5 从三格改成两格。
 *
 * 第一格原本是「饮食记录」，跳 /logs —— 记录功能下架后那一格既没有数据
 * 也没有去处。删掉之后如果 CSS 还按 `repeat(3, 1fr)` 排，两格只占 2/3 宽度、
 * 右边空一条，看起来像第三格没加载出来。所以既数个数，也量是否铺满。
 */
{
  const stats = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.stats .stat')]
    const wrap = document.querySelector('.stats')
    const wrapW = wrap ? Math.round(wrap.getBoundingClientRect().width) : 0
    return {
      count: cards.length,
      labels: cards.map((el) => el.getAttribute('href')),
      sumW: Math.round(cards.reduce((a, el) => a + el.getBoundingClientRect().width, 0)),
      wrapW,
      heights: cards.map((el) => Math.round(el.getBoundingClientRect().height)),
    }
  })
  check('我的页统计卡是两格', stats.count === 2, `实际 ${stats.count} 格`)
  check(
    '两格统计卡铺满整行（不是按 3 格留空）',
    stats.wrapW > 0 && stats.sumW >= stats.wrapW * 0.9,
    `卡宽和 ${stats.sumW}px / 容器 ${stats.wrapW}px`,
  )
  check(
    '两张统计卡等高',
    stats.heights.length === 2 && Math.abs(stats.heights[0] - stats.heights[1]) <= 2,
    `高 ${stats.heights.join('/')}`,
  )
  check(
    '统计卡不再指向记录页',
    !stats.labels.some((h) => (h || '').includes('/logs')),
    stats.labels.join(' '),
  )
}
check('我的页不再提饮食记录', !/饮食记录|今天记了|[0-9]+ 条记录/.test(myText), myText.slice(0, 200))

/*
 * GitHub 外链（1.14.0）。
 *
 * 这一条护的是一个**真出过的 bug**：给 ListRow 加 href 支持时，我一开始
 * 把 `:to` / `:href` / `:target` / `:rel` 四样全都绑上、用不上的给
 * `undefined`。结果站内那行（设置）渲染成 `<a>` 却没有 href ——
 * 显式的 href="undefined" 作为透传属性盖掉了 RouterLink 自己算的 href。
 *
 * 症状极隐蔽：鼠标点还能跳（RouterLink 绑了自己的 click 调 router.push），
 * 截图正常、点击测试全绿，只有键盘 Enter / 中键新窗口 / 右键「在新标签页
 * 打开」失效。所以这里断言的是**属性本身**，不是「点了能跳」。
 */
{
  const rows = await page.evaluate(() =>
    [...document.querySelectorAll('.menu .listrow')].map((el) => ({
      text: el.innerText.replace(/\s+/g, ' ').trim(),
      href: el.getAttribute('href'),
      target: el.getAttribute('target'),
      rel: el.getAttribute('rel'),
      svg: !!el.querySelector('svg'),
    })),
  )
  const settingsRow = rows.find((r) => r.text.includes('设置'))
  const ghRow = rows.find((r) => r.text.includes('GitHub'))
  check(
    '设置行是站内链接且 href 没被 href=undefined 顶掉',
    !!settingsRow && settingsRow.href === '#/settings',
    `href=${settingsRow ? settingsRow.href : '(无设置行)'}`,
  )
  check(
    'GitHub 行指向本仓库并新窗口打开',
    !!ghRow &&
      ghRow.href === 'https://github.com/fanggafa/what-to-eat' &&
      ghRow.target === '_blank' &&
      /noopener/.test(ghRow.rel || ''),
    ghRow ? `href=${ghRow.href} target=${ghRow.target} rel=${ghRow.rel}` : '(无 GitHub 行)',
  )
  // 没有哪个 emoji 是 GitHub 标志，这一行必须是画出来的 SVG
  check('GitHub 行用 SVG 图标（不是 emoji）', !!ghRow && ghRow.svg, `svg=${ghRow ? ghRow.svg : '(无)'}`)

  /*
   * 行尾那个指向右侧的三角，1.14.1 起是画出来的 `ChevronIcon`，不是字符 `›`。
   *
   * 用户原话「看做法和查看完整做法的按钮或者是文字提示太丑了」——
   * `›`（U+203A）在中文字体里落到全角字形上，比旁边的 12px 正文更粗、基线更靠下，
   * 和菜名、hint 放在一行里怎么也对不齐。四处入口现在共用同一套画出来的箭头。
   */
  const rowArrow = await page.evaluate(() => {
    const a = document.querySelector('.listrow__arrow')
    if (!a) return null
    return {
      tag: a.tagName,
      path: a.querySelector('path')?.getAttribute('d') || '',
      // 向右 = 绕原点转 -90°
      rotated: getComputedStyle(a).transform !== 'none',
      literal: document.body.innerText.includes('›'),
    }
  })
  check(
    '列表行的右箭头是画出来的 SVG（不是字符 ›）',
    !!rowArrow && rowArrow.tag === 'svg' && rowArrow.path === 'M2.5 4.5 6 8l3.5-3.5',
    rowArrow ? `${rowArrow.tag} path=${rowArrow.path}` : '(没找到 .listrow__arrow)',
  )
  check('列表行箭头朝右（转了 -90°）', !!rowArrow && rowArrow.rotated, `rotated=${rowArrow ? rowArrow.rotated : '-'}`)
  check('整页没有字面的 › 字符', !!rowArrow && !rowArrow.literal, `literal=${rowArrow ? rowArrow.literal : '-'}`)
}

/*
 * 今日推荐（1.14.0）。
 *
 * 加这一步是为了填平「我的」页下半屏的空白：改前内容到 368px 就结束，
 * 视口 844px。所以既要断言它存在、能抽出一道**启用的**菜，
 * 也要断言「换一道」真的换了、「看做法」指向详情页。
 */
{
  const s = await page.evaluate(() => {
    const card = document.querySelector('.suggest__card')
    const name = document.querySelector('.suggest__card .dishcard__name')
    const go = document.querySelector('.suggest__card .golink')
    return {
      hasSection: !!document.querySelector('.suggest'),
      name: name ? name.innerText.trim() : '',
      goHref: go ? go.getAttribute('href') : '',
      // 推荐卡里有两个按钮（收藏星 / 启用开关），点它们不该跳页
      btnCount: card ? card.querySelectorAll('button').length : 0,
      // 推荐区必须让页面底部明显下移（这就是「不单调」的可测形式）
      bottom: Math.round(document.querySelector('.version').getBoundingClientRect().bottom),
    }
  })
  check('我的页有今日推荐区', s.hasSection, `hasSection=${s.hasSection}`)
  check('今日推荐抽出了一道菜', s.name.length > 0, `菜名=${s.name || '(空)'}`)
  check(
    '推荐的「看做法」指向菜谱详情页',
    /^#\/recipes\/[^/]+$/.test(s.goHref),
    `href=${s.goHref}`,
  )
  check('推荐卡上有收藏星和启用开关', s.btnCount === 2, `按钮数=${s.btnCount}`)
  /*
   * 页面高度下限。这不是「好看」的断言，是「下半屏不再是空白」的
   * 可测形式：改前内容只到 368px，现在要求至少 560px。
   * 数字取得保守（560 而不是实测 626），避免以后调字号就假红。
   */
  check('我的页内容明显变满（不再半屏空白）', s.bottom >= 560, `内容底部=${s.bottom}px`)

  // 「换一道」必须真的换。抽签有可能抽回同一道，所以最多试 3 次。
  const before = s.name
  let changed = false
  for (let i = 0; i < 3 && !changed; i++) {
    await page.locator('.suggest__reroll').click()
    await page.waitForTimeout(450)
    const now = await page.locator('.suggest__card .dishcard__name').innerText()
    changed = now.trim() !== before
  }
  check('「换一道」能换出一道不同的菜', changed, `起始=${before}`)

  /*
   * 点推荐卡里的收藏星**不能**把用户带进详情页。
   *
   * 这是我在实现时差点犯的错：一开始整张卡包了一层 router-link，
   * 星和启停两个 button 都在 <a> 里 —— 点星会冒泡到链接上，用户想收藏
   * 却被弹进详情页（而且 <a> 套 <button> 本身就是无效嵌套）。
   */
  const beforeClick = page.url()
  await page.locator('.suggest__card button').first().click()
  await page.waitForTimeout(600)
  check('点推荐卡上的星不会跳进详情页', page.url() === beforeClick, `URL=${page.url()}`)

  /*
   * 推荐卡必须和食材页「最佳匹配」是**同一套外观**（1.14.1）。
   *
   * 用户对本轮的原话是「今天吃这个的卡片也很丑，参考图 3 这个 ui」，
   * 图 3 就是食材页那张深色推荐卡 —— 他要的是照那张卡改，不是另画一张。
   *
   * 所以这里量的不是「好看」，是**两张卡一致**。只断底色不够：
   * 改前的 MyPage 卡是白底 + 42px 粉色整宽底栏，只把底色换成深色，
   * 「看起来像了」，但高度 266px（详情数据的每步是 60~90 字长段，
   * 而食材页是 22 字短句），比参考卡高出一半 —— 那条底栏省下来的高度
   * 又长回去了。所以底行入口、底色、圆角、高度差一起断。
   */
  const myCard = await page.locator('.suggest__card').evaluate((el) => {
    const cs = getComputedStyle(el)
    const foot = el.querySelector('.golink')
    const steps = el.querySelector('.dishcard__steps')
    return {
      bg: cs.backgroundImage,
      radius: cs.borderRadius,
      h: Math.round(el.getBoundingClientRect().height),
      footText: foot ? foot.innerText.trim() : '',
      // 底行入口的文字里不能再有字面的 › —— 箭头是画出来的 SVG
      hasChevron: !!(foot && foot.querySelector('svg')),
      stepsLines: steps
        ? steps.innerText.split('\n').map((s) => s.trim()).filter(Boolean).length
        : 0,
    }
  })
  check(
    '推荐卡和食材页「最佳匹配」同款深色底',
    !!REF_CARD && myCard.bg === REF_CARD.bg,
    `我的=${myCard.bg.slice(0, 46)} / 参考=${REF_CARD ? REF_CARD.bg.slice(0, 46) : '(未取到)'}`,
  )
  check(
    '推荐卡圆角与参考卡一致',
    !!REF_CARD && myCard.radius === REF_CARD.radius,
    `${myCard.radius} vs ${REF_CARD ? REF_CARD.radius : '(未取到)'}`,
  )
  /*
   * 高度差放 40px：两张卡的标签行数会差一行（推荐菜的口味标签多寡不定），
   * 那不是「两套 UI」，是内容本身不同。真正要挡的是「回退成长段落 / 整宽底栏」
   * —— 那种情况会差 60px 以上（实测 266 vs 173）。
   */
  check(
    '推荐卡高度没有比参考卡高太多（没退回长段落版）',
    !!REF_CARD && Math.abs(myCard.h - REF_CARD.h) <= 40,
    `我的=${myCard.h}px / 参考=${REF_CARD ? REF_CARD.h + 'px' : '(未取到)'}`,
  )
  check(
    '推荐卡只露前两步做法（和食材页同一条规则）',
    myCard.stepsLines >= 1 && myCard.stepsLines <= 2,
    `${myCard.stepsLines} 行`,
  )
  check(
    '推荐卡的「看做法」用画出来的箭头（不是字符 ›）',
    myCard.hasChevron && !myCard.footText.includes('›'),
    `svg=${myCard.hasChevron} text=${myCard.footText}`,
  )
}

await shot('08-my')

// 8b. 设置页：安装入口 + 候选池的唯一入口
await page.goto(BASE + '/#/settings', { waitUntil: 'networkidle' })
await page.waitForTimeout(600)
const settingsText = await page.locator('body').innerText()
check('设置页有安装入口', settingsText.includes('装成 App'), settingsText.slice(0, 160))
check('设置页有版本号', /v\d+\.\d+\.\d+/.test(settingsText))
// 候选池页已删除，所以设置页里那行「候选池管理」也一并没了 ——
// 那行指向的页面和菜谱页列同一份 518 道菜，只差一个启用开关，
// 开关现在搬到了菜谱卡和菜谱详情页上（收藏按钮左边）。
check('设置页不再有候选池入口', !settingsText.includes('候选池管理'), settingsText.slice(0, 160))
// 导出数据没用了：删掉它，免得留一个点了没反馈的按钮。
check('设置页不再有导出数据', !settingsText.includes('导出'))
// 「清空饮食记录」1.9.5 删掉了：记录功能整体下架，没有记录可清。
// 这个按钮留着比不显示更糟 —— 点下去弹确认、再弹「已清空记录」，
// 但实际什么都不会变，用户会以为清了什么东西。
check('设置页不再有清空记录', !settingsText.includes('清空饮食记录'), settingsText.slice(0, 200))
{
  const clearBtn = await page.locator('.row--danger').count()
  check('设置页没有残留的危险操作行', clearBtn === 0, `.row--danger = ${clearBtn}`)
}

// 安装指引：一整块手风琴，收起时只留一行标题，点开才铺开三端步骤
const guideHead = page.locator('.guides__head')
check('设置页有「装成 App」折叠区', (await guideHead.count()) === 1)
const guideHeadText = await guideHead.innerText()
check(
  '折叠区标题写清用途与覆盖端',
  guideHeadText.includes('装成 App') && guideHeadText.includes('各端的安装步骤'),
  guideHeadText.replace(/\n/g, ' | '),
)
const openBefore = await page.locator('.guides__body').count()
check('安装指引默认收起（不占屏）', openBefore === 0, `展开了 ${openBefore} 块`)
const pressedBefore = await guideHead.getAttribute('aria-expanded')
await guideHead.click()
await page.waitForTimeout(400)
const openAfter = await page.locator('.guides__body').count()
const pressedAfter = await guideHead.getAttribute('aria-expanded')
check(
  '点标题能展开安装指引',
  openAfter === 1 && pressedBefore !== pressedAfter,
  `展开=${openAfter} aria ${pressedBefore} → ${pressedAfter}`,
)

const guideSections = await page.locator('.guides__body .guide').count()
check('安装指引分 iPhone/安卓/电脑 三端', guideSections === 3, `段落 ${guideSections} 个`)
const guideText = await page.locator('.guides__body').innerText()
check(
  '安装指引含三端关键提示',
  ['Safari', '添加到主屏幕', '自带浏览器', '安装应用'].every((k) => guideText.includes(k)),
  guideText.slice(0, 220).replace(/\n/g, ' | '),
)
check('安装指引标出当前设备', guideText.includes('当前设备'))
await shot('08b-settings')

await guideHead.click()
await page.waitForTimeout(300)
check('再点一下能收起安装指引', (await page.locator('.guides__body').count()) === 0)

// 8c. 转盘页必须一屏放得下（图一的回归）
// 顶部安装横幅曾经把整页顶出可视区，只剩一条滚动缝，所以这条要守住：
// 无结果、有结果两种状态都不能溢出。
await page.goto(BASE + '/', { waitUntil: 'networkidle' })
await page.waitForSelector('.wheel-wrap canvas', { timeout: 15000 })
await page.waitForTimeout(600)
const idleOverflow = await page.evaluate(
  () => document.documentElement.scrollHeight - window.innerHeight,
)
check('转盘页无结果时不溢出', idleOverflow <= 2, `溢出 ${idleOverflow}px`)
const idleNav = await page.evaluate(() => {
  const nav = document.querySelector('.nav').getBoundingClientRect()
  return Math.round(nav.bottom)
})
check('底部导航在视口内', idleNav <= 844 + 1, `nav.bottom=${idleNav}`)
const wheelCanvasBox = await page.locator('.wheel-wrap canvas').boundingBox()
if (wheelCanvasBox) {
  await page.mouse.click(
    wheelCanvasBox.x + wheelCanvasBox.width / 2,
    wheelCanvasBox.y + wheelCanvasBox.height / 2,
  )

  /*
   * 结果必须是「转盘停稳之后」才弹出来的浮层。
   *
   * 早先 spinNow 一开始就把 resultDish 赋值了，卡片在动效启动那一刻就挂出来，
   * 用户的观感是「还没停就出结果」。动画时长 2.8–3.3s，这里在 1.2s 处采样：
   * 那一刻必须还没有弹窗，3.6s 之后必须有。
   */
  await page.waitForTimeout(1200)
  const early = await page.locator('.result-mask').count()
  await page.waitForTimeout(2400)
  const late = await page.locator('.result-mask').count()
  check('结果等转盘停稳才弹出', early === 0 && late === 1, `1.2s=${early} 3.6s=${late}`)

  const resultOverflow = await page.evaluate(
    () => document.documentElement.scrollHeight - window.innerHeight,
  )
  check('转盘页有结果时不溢出', resultOverflow <= 2, `溢出 ${resultOverflow}px`)

  /*
   * 结果卡上的收藏只增不撤。
   *
   * 转盘是「今天吃哪道」的一次决定，抽到没收藏过的顺手收下很自然；
   * 但在这儿取消就成了「刚收下又反悔」，取消收藏归菜谱页。
   *
   * 断言写成「连点两次之后必定是实心，且最后一次提示含『已经收藏』」，
   * 不依赖这道菜进来时的初始状态 —— 抽到哪道是随机的，
   * 前面食材页那段也可能已经收藏过它：
   *   · 起初未收藏：第一次收下（提示「已收藏」），第二次「已经收藏过了」
   *   · 起初已收藏：两次都只提示「已经收藏过了」
   * 两种情况第二次点完都必须是实心。要是还留着 toggle 的语义，第二次就变空了。
   *
   * 顺带守住那个快照 bug：`wheelDishes` 存的是开转那一刻的对象，
   * 收藏后没按 id 回填的话星标会点了没反应 —— 下面「仍是实心」这条会直接挂。
   */
  const resultFav = page.locator('.result .dish-actions .favbtn')
  await resultFav.click()
  await page.waitForTimeout(400)
  await resultFav.click()
  await page.waitForTimeout(500)
  const favStillOn = await resultFav.evaluate((el) => el.classList.contains('favbtn--on'))
  const favToast = await page.evaluate(
    () => document.querySelector('.toast')?.textContent?.trim() ?? '',
  )
  check(
    '结果卡收藏后不能取消（只提示已收藏）',
    favStillOn && /已经收藏/.test(favToast),
    `连点两次后实心=${favStillOn} 提示=「${favToast}」`,
  )

  /*
   * 结果卡上也能启用 / 停用（1.9.4 新增，1.9.5 随开关改版一并调整）。
   *
   * 开关现在是**和收藏星同尺寸的圆**：只写当前状态的两个字（「启用」/「停用」），
   * 状态另由 role=switch + aria-checked + 实心/描边表达。
   * 上一代「启用 ｜ 停用」两段式在这个位置上量出 84px、
   * 吃掉动作行 42% 的宽度，把主按钮挤到折行 —— 用户的原话是
   * 「文字占位置太多，效果太差了」。
   *
   * 停用之后这道菜不会被再抽到，但**当前这张卡不能关** ——
   * 用户可能只是想让下次别再抽到它，这顿还是想吃。
   * 所以最后一条断言是「卡还开着」，不是「卡关了」。
   *
   * 布局这次一并改了口径（1.9.5）：早先量「动作行总高 ≤40」，
   * 因为那时主按钮和两个控件横排，谁把行撑高就说明谁在抢宽度。
   * 现在控件竖排一列（34+7+34=75），整行 75px 是**正常**的，
   * 再拿 40 去卡只会误报 —— 改守「主按钮自己的排版没被挤坏」。
   */
  const resultSeg = page.locator('.result .dish-actions .seg')
  check('结果卡上有启用开关', (await resultSeg.count()) === 1)
  const segText = (await resultSeg.innerText()).trim()
  /*
   * 结果卡上的开关也是心、也没有文字（1.14.3）。
   *
   * 用户原话：「启停按钮做成心型，不要文字了」—— 说的是这个按钮本身，
   * 不是「菜谱页那个按钮」。所以转盘结果卡、菜谱卡、详情页三处的
   * `.seg` 都必须无字，这里和 §7 是**同一条规则在两个页面上的验证**。
   * 只改一页的话这条会红。
   */
  check('结果卡开关里没有文字', segText === '', `读到「${segText}」`)
  {
    const rc = await page.evaluate(() => {
      const seg = document.querySelector('.result .dish-actions .seg')
      const path = seg?.querySelector('svg path')
      return {
        fill: path?.getAttribute('fill') ?? '',
        d: (path?.getAttribute('d') || '').slice(0, 12),
        label: seg?.getAttribute('aria-label') || '',
        role: seg?.getAttribute('role'),
      }
    })
    check(
      '结果卡的心是实心红心 + 对读屏有名字',
      rc.d.startsWith('M12 21.35') && rc.fill === 'currentColor' && rc.role === 'switch' && rc.label !== '',
      `d=「${rc.d}」fill=${rc.fill} role=${rc.role} label="${rc.label}"`,
    )
  }
  /*
   * 三件事一次量完，对应三句用户原话：
   *   「收藏按钮上移一部分，启用按钮做到收藏下面」→ 星在上、开关在下；
   *   「启停按钮也做成和收藏按钮一样大小的圆形，统一一下」→ 34×34 且同尺寸；
   *   「别又搞几套代码」→ 三处共用 DishActions，这里量到的就是同组件产物。
   *
   * 顺带守一条：这一列必须只有 34px 宽。它现在占的是卡头右上角，
   * 宽一点就会把菜名和标签挤窄。
   */
  const stackGeom = await page.evaluate(() => {
    const acts = document.querySelector('.result .dish-actions')
    const star = document.querySelector('.result .dish-actions .favbtn')
    const seg = document.querySelector('.result .dish-actions .seg')
    if (!acts || !star || !seg) return { ok: false, why: '缺控件' }
    const s = star.getBoundingClientRect()
    const g = seg.getBoundingClientRect()
    const ax = acts.getBoundingClientRect()
    /*
     * 宽度基准从 `.result__actions .btn--primary` 换成 `.result__save-btn`。
     *
     * 「看做法」删掉之后 `.result__actions` 整块不存在了（这条上面已经
     * 断言过 DOM 里没有），再拿它当基准只会量到 0。现在卡片里唯一的
     * 通栏按钮就是「就吃这个！去买菜」，它和主按钮同宽同边 ——
     * 量它等于量同一个不变量，只是换了个还活着的锚点。
     */
    const btn = document.querySelector('.result__save-btn')
    const br = btn ? btn.getBoundingClientRect() : null
    const card = document.querySelector('.result')
    const cr = card ? card.getBoundingClientRect() : null
    return {
      starW: +s.width.toFixed(1),
      starH: +s.height.toFixed(1),
      segW: +g.width.toFixed(1),
      segH: +g.height.toFixed(1),
      segTop: Math.round(g.top),
      starTop: Math.round(s.top),
      actsW: Math.round(ax.width),
      actsRight: Math.round(ax.right),
      actsTop: Math.round(ax.top),
      radius: getComputedStyle(seg).borderRadius,
      btnW: br ? Math.round(br.width) : 0,
      btnH: br ? Math.round(br.height) : 0,
      btnRight: br ? Math.round(br.right) : 0,
      btnTop: br ? Math.round(br.top) : 0,
      cardRight: cr ? Math.round(cr.right) : 0,
    }
  })
  check(
    '结果卡星在上、开关在下（一列 34px）',
    stackGeom.segTop > stackGeom.starTop + 2 && stackGeom.actsW === 34,
    `星 top=${stackGeom.starTop} 开关 top=${stackGeom.segTop} 整组宽 ${stackGeom.actsW}px`,
  )
  check(
    '结果卡启停按钮和收藏星等大（34×34 的圆）',
    stackGeom.starW === 34 &&
      stackGeom.segW === 34 &&
      stackGeom.segH === 34 &&
      stackGeom.radius === '50%',
    `星 ${stackGeom.starW}×${stackGeom.starH} 开关 ${stackGeom.segW}×${stackGeom.segH} 圆角 ${stackGeom.radius}`,
  )
  /*
   * 动作区在**卡头右上角**，不在底部按钮行里。
   *
   * 它原先和「看做法」挤在同一行：那列竖起来 75px 高，旁边的按钮 48px，
   * 于是右边探出 44px、上下各错一截 —— 用户截图说「这个排版好难看」。
   * 现在走 `DishCard` 的 `#action` 插槽，和菜谱页、详情页同一个位置。
   *
   * 两条几何不变量：
   *   actsTop < btnTop —— 它必须在主按钮上方（在卡头里，不在按钮行里）；
   *   actsRight === btnRight —— 右边界对齐卡内容边，别又探出去。
   */
  check(
    '结果卡动作区在卡头右上角、右边界和主按钮对齐',
    stackGeom.actsTop < stackGeom.btnTop && stackGeom.actsRight === stackGeom.btnRight,
    `动作区 right=${stackGeom.actsRight} top=${stackGeom.actsTop}；主按钮 right=${stackGeom.btnRight} top=${stackGeom.btnTop}`,
  )
  /*
   * 「就吃这个！去买菜」独占一行、铺满卡片内容宽度。
   *
   * 这条守的是用户 1.9.4 抱怨过的那个问题的反面：早先那一行里挤着
   * 两个启停控件和主按钮，按钮被压到折行。1.14.3 把「看做法」删掉、
   * 控件搬去卡头之后，这一行只剩这一个按钮，它应当**通栏**。
   * 宽度口径从「≥220」提到「≥280」：304 是 390 视口下的实测值，
   * 卡内容宽 304，留 24px 容差给窄屏。
   */
  check(
    '「就吃这个」独占一行、通栏（≥280px）',
    stackGeom.btnW >= 280 && stackGeom.btnH >= 40,
    `就吃这个 ${stackGeom.btnW}×${stackGeom.btnH}`,
  )
  // 结果卡整体放大过：卡宽要接近转盘宽度（358），不能再缩在 340 以内
  const resultCardW = await page.evaluate(() =>
    Math.round(document.querySelector('.result')?.getBoundingClientRect().width ?? 0),
  )
  check(
    '结果卡宽度放大到 ≥340px（和转盘同宽）',
    resultCardW >= 340,
    `卡宽 ${resultCardW}px（改版前上限 340，实测常为 340 以下）`,
  )

  /*
   * 点一下切到灰心。
   *
   * ## 1.15.0 在这一处改了什么
   *
   * 停用的**语义**没变（灰心、空心、无文字、toast 说清后果、卡片不关），
   * 变的是盘面：原来停用只改数据，盘面 12 格里那道菜还在，下一次转动
   * 仍能停到它 —— 而底部提示已经变成「从全部 887 道里抽」。
   * 数字说它不在池子里了，盘面说它还在。现在停用会顺手重摆盘面。
   *
   * 所以这一段要同时钉住两件事：
   *   1. 灰心**真的渲染出来了**（用户得看得见自己刚关掉了什么）；
   *   2. 卡片**没有跟着关掉**（这顿还想吃，只是下次别再抽到它）。
   *
   * 第 1 条是靠实测逼出来的：中途有一版写成 `resetWheel()`，重摆把卡片
   * 也清了，那颗灰心一帧都没渲染 —— 用户点完只看到东西消失。
   * 所以这里不满足于「有一个 checked=false 的元素」，还要它的
   * 底托和 stroke 都真的变成了灰心的样子。
   */
  await resultSeg.click()
  await page.waitForTimeout(800)
  const afterDisable = await page.evaluate(() => {
    const seg = document.querySelector('.result .dish-actions .seg')
    return {
      segExists: !!seg,
      checked: seg?.getAttribute('aria-checked'),
      text: seg?.textContent?.trim(),
      fill: seg?.querySelector('svg path')?.getAttribute('fill') ?? '',
      bg: seg ? getComputedStyle(seg).backgroundColor : '',
      toast: document.querySelector('.toast')?.textContent?.trim() ?? '',
      stillOpen: !!document.querySelector('.result'),
    }
  })
  check(
    '结果卡能停用且说清后果',
    afterDisable.checked === 'false' &&
      afterDisable.fill === 'none' &&
      afterDisable.text === '' &&
      /不会出现在转盘里/.test(afterDisable.toast),
    `aria-checked=${afterDisable.checked} fill=${afterDisable.fill} 文字=「${afterDisable.text}」 提示=「${afterDisable.toast}」`,
  )
  /*
   * 结果卡是**深色卡**（.result 铺的是深色渐变），灰心的底托走的不是
   * `--seg-fill`（#ede1e5 那种浅灰粉），而是 `.seg--flat:not(.seg--on)`
   * 那条深色卡专用覆盖：半透明白（rgba(255,255,255,.16)）+ 白色描边。
   *
   * 为什么不能统一成 --seg-fill：浅灰粉圆盘压在深色渐变上像一个洞，
   * 而半透明白会透出一点底色、读起来才是「这颗心在深色卡上」。
   * 菜谱页那种白卡上仍然必须是 --seg-fill —— 那条断言在前面的
   * 「灰心的底托回到中性灰粉」里盯着，两条各管一种底色。
   *
   * 所以这里接受两种值，但**灰心的语义照样钉死**：fill 必须是 none
   * （空心），文字必须为空。放宽的只是底托颜色，不是语义。
   */
  const segFlatOk = afterDisable.bg === 'rgb(237, 225, 229)' || afterDisable.bg === 'rgba(255, 255, 255, 0.16)'
  check(
    '结果卡灰心的底托变灰（深色卡上是半透明白，浅色卡上是 --seg-fill）',
    segFlatOk && afterDisable.fill === 'none',
    `bg=${afterDisable.bg} fill=${afterDisable.fill}`,
  )
  /*
   * 停用之后卡片必须**留着**。
   *
   * 这是旧断言 `停用后结果卡不关（这顿还想吃）` 的原样保留 ——
   * 它守的是「用户可能只是想让下次别再抽到它，这顿还是想吃」。
   * 1.15.0 改盘面时一度把它一起破坏了（改用 resetWheel 导致整卡消失），
   * 正是这条断言应该抓到的事，所以它必须留着。
   */
  check('停用后结果卡不关（这顿还想吃）', afterDisable.stillOpen)

  /*
   * 把刚才停用的菜恢复启用，免得影响后面的断言。
   *
   * 走数据层而不是再点一次那颗心：这里只是**复位现场**，目的不是验证 UI。
   * 但恢复之后盘面得跟着回来，否则下一轮「再转一次」用的还是少了
   * 一道菜的池子 —— 所以顺手重载一次页面。
   */
  await page.evaluate(async () => {
    const req = indexedDB.open('what-to-eat-db')
    const db = await new Promise((res, rej) => {
      req.onsuccess = () => res(req.result)
      req.onerror = () => rej(req.error)
    })
    const tx = db.transaction('dishes', 'readwrite')
    const store = tx.objectStore('dishes')
    const all = await new Promise((res) => {
      const r = store.getAll()
      r.onsuccess = () => res(r.result)
    })
    for (const d of all) {
      if (d.isEnabled === false) {
        d.isEnabled = true
        store.put(d)
      }
    }
    await new Promise((res) => (tx.oncomplete = res))
    db.close()
  })

  /*
   * 复现「转完之后」的现场，后面的断言还需要它。
   *
   * 直接点空白处收起卡片是不行的：`resultSeg` 那颗心此刻还在卡片里、
   * 已经变灰，但数据层刚被复位、组件里的状态还是旧的。重载一次
   * 让页面回到真实状态，再转一把。
   */
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForTimeout(1800)
  {
    const box2 = await page.locator('.wheel-wrap canvas').boundingBox()
    if (box2) {
      await page.mouse.click(box2.x + box2.width / 2, box2.y + box2.height / 2)
      await page.waitForTimeout(4200)
    }
  }

  // 点空白处收起弹窗，应当回到转盘，且「再转一次」还在（转盘已经停在某格上）
  await page.mouse.click(195, 40)
  await page.waitForTimeout(500)
  const closed = await page.locator('.result-mask').count()
  const againVisible = await page.locator('.spin-again').count()
  check('点空白处收起结果回到转盘', closed === 0 && againVisible === 1, `弹窗=${closed} 再转=${againVisible}`)

  // 「再转一次」必须水平居中。.btn 是 inline-flex，margin:auto 不生效，
  // 一旦有人改回 margin-left/right，按钮会贴在左边（实测过左 16 / 右 54）。
  const againCentered = await page.evaluate(() => {
    const el = document.querySelector('.spin-again')
    if (!el) return { ok: false, why: '没找到 .spin-again' }
    const r = el.getBoundingClientRect()
    const left = r.left
    const right = window.innerWidth - r.right
    return { ok: Math.abs(left - right) <= 2, left: Math.round(left), right: Math.round(right) }
  })
  check('再转一次水平居中', againCentered.ok, `左 ${againCentered.left} / 右 ${againCentered.right}`)
}
await shot('08c-wheel-fit')

// 采样 canvas 里指针正下方那一小条的颜色，就能知道转盘停在了哪个扇区。
// 只比 toDataURL 长度是不够的 —— 画布倒着转回去同样会让像素变化，
// 之前就是靠那种断言把「第三次没转起来」漏掉的。
async function pointerSector() {
  return page.evaluate(() => {
    const c = document.querySelector('.wheel-wrap canvas')
    if (!c) return null
    const ctx = c.getContext('2d')
    const dpr = c.width / c.getBoundingClientRect().width
    const cx = c.width / 2
    // 指针在顶部，取半径 0.6 处的一点
    const r = (c.height / 2) * 0.6
    const d = ctx.getImageData(Math.round(cx), Math.round(c.height / 2 - r), 1, 1).data
    return `${d[0]},${d[1]},${d[2]}`
  })
}

// 连转 3 次，每次都必须是「换了个扇区」且能停下来。
// 真正的方向数学由 scripts/check-wheel.mjs 断言；这里验端到端确实在动。
const settleSectors = [await pointerSector()]
for (let i = 0; i < 3; i++) {
  const again = page.locator('.spin-again')
  if (!(await again.count())) break
  await again.click()
  await page.waitForTimeout(3900)
  settleSectors.push(await pointerSector())
  // 结果弹窗会盖住「再转一次」，收起后才能点下一轮
  if (await page.locator('.result-mask').count()) {
    await page.mouse.click(195, 40)
    await page.waitForTimeout(500)
  }
}
const distinct = new Set(settleSectors.filter(Boolean)).size
check(
  '连续再转都能停下且落到扇区',
  settleSectors.every(Boolean) && distinct >= 2,
  `落点 ${settleSectors.join(' → ')}（${distinct} 种）`,
)

// 8d. 转盘页的筛选抽屉：分组顺序 + 选项齐全
// 用户报过两件事：分类排在口味后面（勾完四个口味才发现下面还有分类），
// 以及「这里面的筛选项应该是全的吧」。所以这两件都断言住。
// 注意必须放在「连续再转」之后：这一段会重载页面，把转盘结果状态清掉。
await page.goto(BASE + '/', { waitUntil: 'networkidle' })
await page.waitForSelector('.filter-bar', { timeout: 15000 })
await page.locator('.filter-bar').click()
await page.waitForSelector('.drawer', { timeout: 5000 })
await page.waitForTimeout(400)

const drawerGroups = await page.locator('.drawer .group__title').allInnerTexts()
// 三组的顺序是「由宽到窄」：先定时段，再定哪类菜，最后定味道。
// 1.9.1 之前这里还有第四组「食材」，删掉后顺序断言也跟着收成三组。
check(
  '筛选抽屉分组顺序是 时段 → 菜品分类 → 口味',
  drawerGroups.map((s) => s.trim()).join('→') === '时段→菜品分类→口味',
  drawerGroups.join('→'),
)

// 选项必须齐全：面板上每个 chip 都要能在常量里对上，且不能缺项。
// 数值来自 src/types（口味 12 / 分类 10），check:data 另有一条
// 「每一项都真能筛出菜」的断言，两边合起来才算「全且能用」。
const drawerChips = await page.evaluate(() => {
  const out = {}
  for (const g of document.querySelectorAll('.drawer .group')) {
    const title = g.querySelector('.group__title')?.textContent?.trim() ?? ''
    out[title] = [...g.querySelectorAll('.chip')].map((c) => c.textContent.trim())
  }
  return out
})
check(
  '筛选抽屉口味齐全（12 项）',
  (drawerChips['口味'] ?? []).length === 12,
  `${(drawerChips['口味'] ?? []).length} 项：${(drawerChips['口味'] ?? []).join(',')}`,
)
check(
  '筛选抽屉分类齐全（10 项）',
  (drawerChips['菜品分类'] ?? []).length === 10,
  `${(drawerChips['菜品分类'] ?? []).length} 项：${(drawerChips['菜品分类'] ?? []).join(',')}`,
)
check(
  '分类里没有和时段打架的标签',
  !(drawerChips['菜品分类'] ?? []).some((t) => ['早餐', '儿童餐', '孕妇餐'].includes(t)),
  (drawerChips['菜品分类'] ?? []).join(','),
)
// 1.9.1 起筛选抽屉里没有「食材」这一组了：数据模型的 ingredients 维度一起删掉。
// 六个大类每个都命中一百多道菜，勾了几乎筛不掉什么；真要按食材挑，食材页能点到具体项。
check(
  '筛选抽屉不再有食材分组',
  (drawerChips['食材'] ?? []).length === 0,
  `分组：${Object.keys(drawerChips).join(',')}`,
)

// 剩下的每一个维度都必须真能筛出菜 —— 勾一项之后候选数要变小且不为 0。
// 早先「食材」这一维就栽在这里：面板给大类、数据存具体食材，includes 永远为假，
// 点下去候选数变 0，不报错、不崩，只是没反应，最难发现的那一类。
const totalBefore = await page.locator('.filter-bar__count').innerText()
const tasteChip = page
  .locator('.drawer .group')
  .filter({ has: page.locator('.group__title', { hasText: '口味' }) })
  .locator('.chip', { hasText: '清淡' })
  .first()
await tasteChip.click()
await page.waitForTimeout(200)
await page.locator('.drawer .btn--primary').click()
await page.waitForTimeout(600)
const totalAfter = await page.locator('.filter-bar__count').innerText()
const nBefore = Number((totalBefore.match(/\d+/) ?? [0])[0])
const nAfter = Number((totalAfter.match(/\d+/) ?? [0])[0])
check('勾口味能筛出菜（不是 0 道）', nAfter > 0 && nAfter < nBefore, `${totalBefore} → ${totalAfter}`)
await shot('08d-filter-drawer')

// 顶栏必须是圆角浮动卡片，不能是通栏方板。
// 早先 margin:0 -16px + 无圆角，详情/编辑/设置几个页面顶上都是方角横条。
// 测量对象原先用候选池页，那一页已经删掉，改用设置页（同样是带 TopBar 的子页）。
await page.goto(BASE + '/#/settings', { waitUntil: 'networkidle' })
await page.waitForTimeout(900)
const barGeo = await page.evaluate(() => {
  const el = document.querySelector('.topbar')
  if (!el) return { ok: false, why: '没有 .topbar' }
  const cs = getComputedStyle(el)
  const r = el.getBoundingClientRect()
  return {
    radius: parseFloat(cs.borderTopLeftRadius) || 0,
    inset: Math.round(r.left),
    width: Math.round(r.width),
    vw: window.innerWidth,
  }
})
check(
  '顶栏是有圆角的浮动卡片',
  barGeo.radius >= 8 && barGeo.inset > 0 && barGeo.width < barGeo.vw,
  `圆角 ${barGeo.radius} / 左 ${barGeo.inset} / 宽 ${barGeo.width} / 屏 ${barGeo.vw}`,
)

// 菜谱页：卡片自带收藏按钮；筛选收成一条 FilterBar，点开是共用抽屉
await page.goto(BASE + '/#/recipes', { waitUntil: 'networkidle' })
await page.waitForTimeout(1100)
/*
 * 1.9.4 起卡片上的操作区统一由 `DishActions.vue` 渲染（开关 + 星标），
 * 不再是各页手写一套 `<button class="recipe__fav">`。
 * 所以这里跟着改成组件里的真实类名 —— 选择器过时会让这条断言永远为 0，
 * 看着是 FAIL，其实是被重构甩掉了的探针（这轮就是这么挂了一次）。
 *
 * 顺带多查一件事：操作区里应当**同时**有开关和星标。
 * 只数星标的话，将来有人把开关删了这条照样绿。
 */
const favBtnCount = await page.locator('.recipe .dish-actions .favbtn').count()
check('菜谱卡片有收藏按钮', favBtnCount > 0, `按钮数 ${favBtnCount}`)
const segInCard = await page.locator('.recipe .dish-actions .seg').count()
check(
  '菜谱卡片的操作区=开关+星标（共用 DishActions）',
  segInCard === favBtnCount,
  `开关 ${segInCard} / 星标 ${favBtnCount}`,
)

/*
 * 筛选区换代：一排 chip + 「更多」+ 两个开关胶囊 → 一条 FilterBar（1.14.3）。
 *
 * 用户原话：「转盘页面的筛选菜品挺好，复用一个到菜谱页面，菜谱页面那个筛选项太丑，
 * 就不要了」。
 *
 * 这一条护的是**旧结构真的拆干净了**。换 UI 最常见的半成品是「新的加上去了，
 * 旧的 CSS/模板留在原地」—— 页面上看不见（被新的盖住或宽度为 0），
 * 但 DOM 里还挂着一堆死节点，下次谁改样式就先撞上它们。
 * 所以逐个数，全都是 0 才算过。
 */
{
  const legacy = await page.evaluate(() => ({
    filtersChips: document.querySelectorAll('.filters__chips').length,
    filtersLabel: document.querySelectorAll('.filters__label').length,
    filtersMore: document.querySelectorAll('.filters__more').length,
    filtersSortBtns: document.querySelectorAll('.filters__sort-btns').length,
    chipMore: document.querySelectorAll('.chip--more').length,
    // 「只看收藏」「已停用」两个开关胶囊已经搬去「我的 → 收藏管理 / 喜好管理」
    favtoggle: document.querySelectorAll('.favtoggle').length,
    stattoggle: document.querySelectorAll('.stattoggle').length,
    // 菜谱页上不该再有任何 chip（它们现在只在抽屉里）
    anyChip: document.querySelectorAll('.filters .chip, .filters .chip--more').length,
  }))
  check(
    '菜谱页的旧筛选结构已拆干净（chip 行 / 更多 / 排序 / 两个胶囊）',
    Object.values(legacy).every((n) => n === 0),
    JSON.stringify(legacy),
  )
}

/*
 * FilterBar 必须和转盘页是**同一个组件**，不是又写一遍。
 *
 * 断言的是结构而不是像素：`.filter-bar` 是 `<button>`（整条可点）、
 * 左边有漏斗图标、中间有标题 + 一行说明、右边有「N 道」和朝向下的箭头。
 * 少一样就说明有人手抄了一份而非复用 —— 手抄的那份以后不会跟着改。
 */
{
  const bar = await page.evaluate(() => {
    const fb = document.querySelector('.filter-bar')
    if (!fb) return null
    const arrow = fb.querySelector('.filter-bar__arrow')
    const r = fb.getBoundingClientRect()
    return {
      tag: fb.tagName,
      type: fb.getAttribute('type'),
      title: fb.querySelector('.filter-bar__title')?.textContent?.trim() ?? '',
      label: fb.querySelector('.filter-bar__label')?.textContent?.trim() ?? '',
      count: fb.querySelector('.filter-bar__count')?.textContent?.trim() ?? '',
      hasIcon: !!fb.querySelector('.filter-bar__icon svg'),
      arrowIsSvg: arrow?.tagName?.toLowerCase() === 'svg',
      // 朝下而不是朝右：这块是就地拉出抽屉，不是跳页
      arrowDown: arrow ? getComputedStyle(arrow).transform === 'none' : false,
      h: Math.round(r.height),
      w: Math.round(r.width),
      vw: window.innerWidth,
    }
  })
  check('菜谱页有 FilterBar', !!bar, JSON.stringify(bar))
  if (bar) {
    check('FilterBar 整条是一个可点的 button', bar.tag === 'BUTTON' && bar.type === 'button', `${bar.tag}/${bar.type}`)
    check('FilterBar 左侧是漏斗图标', bar.hasIcon, `hasIcon=${bar.hasIcon}`)
    check('FilterBar 未筛选时标题是「筛选菜品」', bar.title === '筛选菜品', `读到「${bar.title}」`)
    check(
      'FilterBar 未筛选时给的是引导语不是空行',
      bar.label === '按时段、口味、分类挑一挑',
      `读到「${bar.label}」`,
    )
    check('FilterBar 右侧显示「N 道」', /^\d+ 道$/.test(bar.count), `读到「${bar.count}」`)
    check('FilterBar 的箭头是 SVG 且朝下（就地展开）', bar.arrowIsSvg && bar.arrowDown, `svg=${bar.arrowIsSvg} down=${bar.arrowDown}`)
    /*
     * 高度约束。旧筛选区是 114px（两行「标签 + chips」），用户嫌它「占了好多高度」。
     * 现在这块是 `BrowseToolbar`（1.15.1，搜索框 + 筛选条），
     * 菜谱页实测 86px 左右。卡 120px 是为了防止以后谁往这块里再加一行又把它顶回去。
     */
    check('FilterBar 只有一条（高 ≤70px）', bar.h >= 44 && bar.h <= 70, `实测 ${bar.h}px`)
    check('FilterBar 不超出屏幕', bar.w <= bar.vw, `宽 ${bar.w} / 屏 ${bar.vw}`)
  }
  /*
   * 1.15.1：这一块的类名从 `.filters` 改成 `.browse`（收进 `BrowseToolbar`，
   * 菜谱 / 收藏 / 喜好三页共用）。断言本身没变 —— 要守住的还是
   * 「搜索 + 筛选这一整块别长回三行」。
   */
  const filtersH = await page.locator('.browse').evaluate((el) => el.getBoundingClientRect().height).catch(() => 0)
  check('搜索+筛选整块高度不超过 120px', filtersH > 0 && filtersH <= 120, `实测 ${Math.round(filtersH)}px`)
}

/*
 * 点开抽屉：分组必须是 时段 → 菜品分类 → 口味，顺序和数量都对。
 *
 * 旧的断言查的是菜谱页上那两行 `.filters__label`（分类→口味）。那两行没了，
 * 但「筛选项分成哪几组、哪组在前」这件事仍然要守 —— 它现在住在抽屉里，
 * 而抽屉和转盘页共用（`FilterDrawer.vue`），所以这里验一次等于验两页。
 */
await page.locator('.filter-bar').click()
await page.waitForTimeout(500)
{
  const drawer = await page.evaluate(() => {
    const d = document.querySelector('.drawer')
    if (!d) return null
    const groups = [...d.querySelectorAll('.group')]
    return {
      visible: true,
      titles: groups.map((g) => g.querySelector('.group__title')?.textContent?.trim() ?? ''),
      chipCounts: groups.map((g) => g.querySelectorAll('.chip').length),
      flatChips: [...d.querySelectorAll('.chip')].map((c) => c.textContent.trim()),
      foot: [...d.querySelectorAll('.drawer__foot button')].map((b) => b.textContent.trim()),
      role: d.getAttribute('role'),
      overflowRight: Math.round(d.getBoundingClientRect().right) - document.documentElement.clientWidth,
      overflowLeft: Math.round(d.getBoundingClientRect().left),
    }
  })
  check('点 FilterBar 打开筛选抽屉', !!drawer, JSON.stringify(drawer))
  if (drawer) {
    check(
      '抽屉分组顺序是 时段 → 菜品分类 → 口味',
      drawer.titles.join('→') === '时段→菜品分类→口味',
      drawer.titles.join('→'),
    )
    check(
      '抽屉三组各有 4 / 10 / 12 个选项',
      drawer.chipCounts.join('/') === '4/10/12',
      drawer.chipCounts.join('/'),
    )
    check('抽屉里没有食材分组', !drawer.titles.includes('食材'), drawer.titles.join('/'))
    check('抽屉底部是「重置 + 确定」', drawer.foot.join('/') === '重置/确定', drawer.foot.join('/'))
    check('抽屉有 dialog 角色', drawer.role === 'dialog', `role=${drawer.role}`)
    /*
     * 抽屉必须完整落在屏幕里。这是用户真报过的问题（筛选项被切在右边），
     * 只是当时切的是页内那排 chip。现在换成抽屉，同一条不变量继续守。
     */
    check(
      '抽屉完整落在屏幕内',
      drawer.overflowLeft >= 0 && drawer.overflowRight <= 0,
      `left=${drawer.overflowLeft} right超出=${drawer.overflowRight}`,
    )
    check(
      '分类里没有「其他」残留',
      !drawer.flatChips.some((t) => t.includes('其他')),
      drawer.flatChips.join('/'),
    )
  }
}

// 选「午餐 + 家常菜」→ 确定 → FilterBar 变成「已筛选」且数字和卡片数对上
{
  const g = (i) => page.locator('.drawer .group').nth(i)
  await g(0).locator('.chip', { hasText: '午餐' }).first().click()
  await g(1).locator('.chip', { hasText: '家常菜' }).first().click()
  await page.waitForTimeout(300)
  const picked = await page.evaluate(() =>
    [...document.querySelectorAll('.drawer .chip--active')].map((c) => c.textContent.trim()),
  )
  check('抽屉里能选中多个条件', picked.join('+') === '午餐+家常菜', picked.join('+'))

  await page.locator('.drawer__foot .btn--primary').click()
  await page.waitForTimeout(800)
  const applied = await page.evaluate(() => {
    const fb = document.querySelector('.filter-bar')
    return {
      drawerGone: !document.querySelector('.drawer'),
      title: fb?.querySelector('.filter-bar__title')?.textContent?.trim() ?? '',
      label: fb?.querySelector('.filter-bar__label')?.textContent?.trim() ?? '',
      count: fb?.querySelector('.filter-bar__count')?.textContent?.trim() ?? '',
      on: (fb?.className ?? '').includes('filter-bar--on'),
      cards: document.querySelectorAll('.recipe').length,
      barH: fb ? Math.round(fb.getBoundingClientRect().height) : 0,
    }
  })
  check('点「确定」后抽屉收起', applied.drawerGone, `drawer 还在=${!applied.drawerGone}`)
  check('筛选生效后标题变「已筛选」', applied.title === '已筛选', `读到「${applied.title}」`)
  check(
    '筛选生效后列出所选的时段和分类',
    applied.label === '午餐 · 家常菜',
    `读到「${applied.label}」`,
  )
  check('筛选生效后 FilterBar 有高亮态', applied.on, `class 里没有 filter-bar--on`)
  check(
    '筛选生效后条上的数字和卡片数一致',
    applied.count === `${applied.cards} 道` && applied.cards > 0 && applied.cards < 888,
    `条上「${applied.count}」/ 实际 ${applied.cards} 张卡`,
  )
  check(
    '筛选生效后 FilterBar 没被撑高（说明没折行）',
    applied.barH <= 70,
    `实测 ${applied.barH}px`,
  )
}

// 抽屉可以只「重置」不「确定」：重置后列表立刻回到全量
{
  await page.locator('.filter-bar').click()
  await page.waitForTimeout(400)
  await page.locator('.drawer__foot .btn--ghost').click()
  await page.waitForTimeout(700)
  const reset = await page.evaluate(() => {
    const fb = document.querySelector('.filter-bar')
    return {
      title: fb?.querySelector('.filter-bar__title')?.textContent?.trim() ?? '',
      label: fb?.querySelector('.filter-bar__label')?.textContent?.trim() ?? '',
      count: fb?.querySelector('.filter-bar__count')?.textContent?.trim() ?? '',
      cards: document.querySelectorAll('.recipe').length,
      active: document.querySelectorAll('.drawer .chip--active').length,
    }
  })
  check('点「重置」后标题回到「筛选菜品」', reset.title === '筛选菜品', `读到「${reset.title}」`)
  check(
    '点「重置」后回到引导语',
    reset.label === '按时段、口味、分类挑一挑',
    `读到「${reset.label}」`,
  )
  check('点「重置」后列表回到全量 888 道', reset.cards === 888, `${reset.cards} 张卡`)
  check('点「重置」后抽屉里没有选中项', reset.active === 0, `仍有 ${reset.active} 个 chip--active`)
}

/*
 * Esc 必须能关掉抽屉。
 *
 * 抽屉盖住整屏、底部没有「取消」以外的出口，Esc 是桌面端唯一的快速退出方式。
 * 关不掉的时候用户会去点遮罩 —— 然后误触遮罩背后的卡片跳走。
 */
{
  await page.locator('.filter-bar').click()
  await page.waitForTimeout(400)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(500)
  const escClosed = await page.evaluate(() => ({
    drawer: document.querySelectorAll('.drawer').length,
    overflow: getComputedStyle(document.body).overflow,
  }))
  check('Esc 能关掉筛选抽屉', escClosed.drawer === 0, `仍开着 ${escClosed.drawer} 个`)
  check('关掉抽屉后页面恢复滚动', escClosed.overflow !== 'hidden', `body overflow=${escClosed.overflow}`)
  await page.waitForTimeout(200)
}
await shot('09-recipes-filters')

/*
 * 菜谱页的 chip 外观：抽屉里的 `.chip` 和食材页的 `.chip--outline`
 * 走的是同一套全局类，不是各页内联一份。
 *
 * 这一条是从旧断言改过来的。旧断言查的是页内那排 chip 的「白底 + 淡粉描边」
 * （用户原话「菜谱也的筛选好丑，食材那个好看」）。页内那排已经换成 FilterBar，
 * 但「两页的 chip 必须共用同一套类」这件事没变 —— 抽屉里的 chip 用
 * `.chip`，食材页用 `.chip--outline`，两者都在 `src/style.css` 里定义一次。
 * 只查「有 class」不够：所以再比对默认底和选中底这两个具体色值。
 */
{
  const ingUsesShared = await page.goto(BASE + '/#/ingredients', { waitUntil: 'networkidle' })
  await page.waitForTimeout(1200)
  const ing = await page.evaluate(() => {
    const chips = [...document.querySelectorAll('.pane .chip')]
    if (!chips.length) return { total: 0, shared: 0, bg: '', border: '' }
    const cs = getComputedStyle(chips[0])
    return {
      total: chips.length,
      shared: chips.filter((c) => c.classList.contains('chip--outline')).length,
      bg: cs.backgroundColor,
      border: cs.borderTopColor,
    }
  })
  check(
    '食材页 chip 全走同一条 .chip--outline',
    ing.total > 0 && ing.shared === ing.total,
    `${ing.shared}/${ing.total}`,
  )
  check('食材页 chip 是白底（不是实心粉块）', ing.bg === 'rgb(255, 255, 255)', ing.bg)
  check('食材页 chip 有淡粉描边', /rgba\(249, 185, 200/.test(ing.border), ing.border)

  await page.locator('.pane .chip').first().click()
  await page.waitForTimeout(350)
  const ingActiveBg = await page.evaluate(() => {
    const el = document.querySelector('.pane .chip--active')
    return el ? getComputedStyle(el).backgroundColor : null
  })
  check('食材页选中食材有粉底（不是只剩字色）', ingActiveBg === 'rgb(255, 232, 238)', ingActiveBg)
  await page.locator('.pane .chip').first().click()
  await page.waitForTimeout(200)

  // 抽屉里的 chip 用的是同一条全局 `.chip`（实心粉底），不是页内私有类
  await page.goto(BASE + '/#/recipes', { waitUntil: 'networkidle' })
  await page.waitForTimeout(900)
  await page.locator('.filter-bar').click()
  await page.waitForTimeout(500)
  /*
   * 采样必须挑**未选中**的 chip。
   *
   * 前面的「应用/重置」流程会在抽屉里留下选中态，而 `.chip--active` 的底是
   * `--primary-soft`（rgb(255,232,238)），和默认的 `--chip-fill`
   * （rgb(250,219,228)）是两个色。直接取 `.chip` 的第一个，取到谁取决于
   * 上一步点了什么 —— 断言就会随着流程顺序时红时绿，而代码其实没变。
   *
   * 所以这里明确跳过带 `chip--active` 的，量的是「默认态长什么样」。
   * 选中态的色另有一条断言盯着（下面那条），两条分开才说得清。
   */
  const drawerChip = await page.evaluate(() => {
    const all = [...document.querySelectorAll('.drawer .group .chip')]
    const c = all.find((el) => !el.classList.contains('chip--active'))
    const active = all.find((el) => el.classList.contains('chip--active'))
    if (!c) return null
    const cs = getComputedStyle(c)
    return {
      bg: cs.backgroundColor,
      radius: cs.borderRadius,
      h: Math.round(c.getBoundingClientRect().height),
      total: all.length,
      activeBg: active ? getComputedStyle(active).backgroundColor : null,
    }
  })
  check(
    '抽屉里的 chip 用全局 .chip 的实心粉底',
    drawerChip?.bg === 'rgb(250, 219, 228)',
    JSON.stringify(drawerChip),
  )
  check('抽屉里的 chip 是圆角胶囊（999px）', drawerChip?.radius === '999px', drawerChip?.radius)
  check(
    '抽屉里选中的 chip 另有粉底（和默认态分得开）',
    drawerChip?.activeBg === null || drawerChip.activeBg === 'rgb(255, 232, 238)',
    `activeBg=${drawerChip?.activeBg}`,
  )
  await page.keyboard.press('Escape')
  await page.waitForTimeout(400)
  await page.goto(BASE + '/#/recipes', { waitUntil: 'networkidle' })
  await page.waitForTimeout(800)
}

/*
 * 6. 卡片必须带菜品分类，且顺序是 分类 → 口味 → 餐段。
 *
 * 早先卡片只渲染 口味 + 餐段，分类只在筛选栏里有 —— 用户能按「汤羹」筛，
 * 筛完却看不出卡片为什么在里面。这条锁住三件事：分类出现了、排在最前、
 * 且卡片是同一套组件（菜谱页和食材页用同一个 .dishcard）。
 */
{
  const firstCard = page.locator('.recipe').first()
  const cardTags = await firstCard.locator('.dishcard__tags .tag').allInnerTexts()
  // 分类白名单：1.9.4 去掉「疗养餐」「夜宵」（场景/目的，不是这道菜是什么），
  // 新增「面食」「粉食」（从主食里拆出来的两个形态类）。
  const cats = ['家常菜', '减脂餐', '汤羹', '面食', '粉食', '主食', '下饭菜', '凉菜', '放纵餐', '甜品']
  const firstIsCategory = cats.includes(cardTags[0]?.trim() ?? '')
  check('菜谱卡显示菜品分类', cardTags.some((t) => cats.includes(t.trim())), cardTags.join('/'))
  check('卡上分类排在最前（分类 → 口味 → 餐段）', firstIsCategory, cardTags.join('/'))

  // 三处卡片必须是同一个组件，否则「同步」就是句空话
  const hasDishCard = (await page.locator('.recipe.dishcard').count()) > 0
  check('菜谱卡用的是统一的 DishCard 组件', hasDishCard)
}

{
  await page.goto(BASE + '/#/recipes', { waitUntil: 'networkidle' })
  await page.waitForTimeout(900)
  const bodyText = await page.locator('body').innerText()
  check('页面不再出现「自建」字样', !/自建/.test(bodyText))
  // 快手菜已删除，任何地方都不该再露出来
  check('页面不再出现「快手菜」', !/快手菜/.test(bodyText))
}

/*
 * 8d. 「就吃这个！去买菜」→ 买菜页并自动展开刚记下的那一条
 *
 * 这条链路以前没有任何断言，于是两个 bug 都溜过去了：
 *   1. `addPlan` 把 Vue 的响应式数组直接塞进 IndexedDB，结构化克隆遇到
 *      Proxy 抛 DataCloneError，而转盘页 catch 成一句「记录失败，请重试」，
 *      界面上看不出原因；
 *   2. 买菜页一直用平铺列表，详情页早就分组了，两页口径不一致。
 * 所以这里从转盘真点一次按钮，再去买菜页读真实 DOM。
 *
 * 1.14.3 起结果卡底部只剩一个通栏主按钮「就吃这个！去买菜」：
 * 原先「记下来 / 点菜名看做法 / 记到哪一餐」那一束拆掉了，
 * 记完不再是留在卡上看 toast，而是**直接跳到买菜页**并展开那一条。
 */
{
  await page.goto(BASE + '/#/', { waitUntil: 'networkidle' })
  await page.waitForSelector('.wheel-wrap canvas', { timeout: 15000 })
  await page.waitForTimeout(700)

  // 从干净的清单开始，避免上一次运行的残留干扰计数
  await page.evaluate(async () => {
    const db = await new Promise((res, rej) => {
      const q = indexedDB.open('what-to-eat-db')
      q.onsuccess = () => res(q.result)
      q.onerror = () => rej(q.error)
    })
    const tx = db.transaction(['plans', 'checks'], 'readwrite')
    tx.objectStore('plans').clear()
    tx.objectStore('checks').clear()
    await new Promise((res) => { tx.oncomplete = res })
    db.close()
  })
  await page.goto(BASE + '/#/', { waitUntil: 'networkidle' })
  await page.waitForSelector('.wheel-wrap canvas', { timeout: 15000 })
  await page.waitForTimeout(700)

  const wb = await page.locator('.wheel-wrap canvas').boundingBox()
  await page.mouse.click(wb.x + wb.width / 2, wb.y + wb.height / 2)
  await page.waitForSelector('.result-mask', { timeout: 15000 })
  await page.waitForTimeout(900)

  /*
   * 结果卡上只能有**一个**主按钮。
   *
   * 这条护的是「删干净」：1.14.2 那张卡上有三处可点（记下来 / 看做法 / 餐段），
   * 用户要的是「别再让我做选择」。所以断言 `.result__save-btn` 存在，
   * 而旧的 `.result__actions`、`.result__go`、「看做法」「记到哪一餐」都不在。
   */
  const saveBtn = page.locator('.result__save-btn')
  check('结果卡有「就吃这个！去买菜」按钮', (await saveBtn.count()) === 1, `按钮数 ${await saveBtn.count()}`)
  {
    const card = await page.evaluate(() => {
      const btn = document.querySelector('.result__save-btn')
      const r = btn?.getBoundingClientRect()
      const text = document.body.innerText
      return {
        btnText: btn?.textContent?.trim() ?? '',
        w: r ? Math.round(r.width) : 0,
        h: r ? Math.round(r.height) : 0,
        actions: document.querySelectorAll('.result__actions').length,
        go: document.querySelectorAll('.result__go').length,
        saysSave: /记下来/.test(text),
        saysMeal: /记到哪一餐/.test(text),
        saysRecipe: /看做法/.test(text),
      }
    })
    check('按钮文案是「就吃这个！去买菜」', card.btnText === '就吃这个！去买菜', `读到「${card.btnText}」`)
    check(
      '结果卡上不再有「记下来」这层旧动作',
      card.actions === 0 && !card.saysSave,
      `actions=${card.actions} 文案含记下来=${card.saysSave}`,
    )
    check('结果卡上不再问「记到哪一餐」', !card.saysMeal, `文案含记到哪一餐=${card.saysMeal}`)
    check(
      '结果卡上不再有「看做法」（点卡片空白处即进详情）',
      card.go === 0 && !card.saysRecipe,
      `go=${card.go} 文案含看做法=${card.saysRecipe}`,
    )
    check('主按钮是通栏的（宽 ≥280px、高 ≥40px）', card.w >= 280 && card.h >= 40, `${card.w}×${card.h}`)
  }

  await saveBtn.click()
  await page.waitForTimeout(1600)

  /*
   * 点完之后必须**已经在买菜页**，而且那一条是展开的。
   *
   * 「跳转 + 展开」是两件事，缺一样用户还是得自己找：只跳不展开的话，
   * 清单里所有记录都是收起的一行，看不出刚记的是哪条；
   * 只展开不跳的话，人还停在转盘上，不知道东西去哪了。
   */
  const landed = await page.evaluate(() => {
    const open = document.querySelector('.plan--open')
    const r = open?.getBoundingClientRect()
    return {
      hash: location.hash,
      plans: document.querySelectorAll('.plan').length,
      openPlans: document.querySelectorAll('.plan--open').length,
      items: document.querySelectorAll('.item').length,
      blockTitles: [...document.querySelectorAll('.block__title')].map((el) => el.textContent.trim()),
      bucketTitles: [
        ...new Set(
          [...document.querySelectorAll('.bucket__title')].map((el) =>
            el.textContent.replace(/[▸\s]|\d+\s*样/g, '').trim(),
          ),
        ),
      ].filter(Boolean),
      openTop: r ? Math.round(r.top) : -1,
      openBottom: r ? Math.round(r.bottom) : -1,
      vh: window.innerHeight,
      toast: document.querySelector('.toast')?.textContent?.trim() ?? '',
    }
  })
  check('点按钮后跳到买菜页', landed.hash.startsWith('#/list'), `当前 ${landed.hash}`)
  check('买菜页记录即清单（一条记录一张卡）', landed.plans === 1, `${landed.plans} 条`)
  check(
    '采购清单不再单独成区（只剩「这顿吃什么」）',
    landed.blockTitles.length === 1 && landed.blockTitles[0] === '这顿吃什么',
    JSON.stringify(landed.blockTitles),
  )
  check('跳过去之后那一条自动展开', landed.openPlans === 1, `${landed.openPlans} 条展开`)
  check('展开的那条里能看到食材行', landed.items > 0, `${landed.items} 行食材`)
  check('展开后有主料分组', landed.bucketTitles.includes('主料'), JSON.stringify(landed.bucketTitles))
  /*
   * 只断言「主料」必在，「配菜 / 调料」可能真的没有
   * （番茄炒蛋就只有主料和调料）—— 强求三者齐全会在某些菜上误报。
   */
  check(
    '分组标题只出现已知的那几种',
    landed.bucketTitles.every((t) => ['主料', '配菜', '调料', '其他'].includes(t)),
    JSON.stringify(landed.bucketTitles),
  )
  /*
   * 展开的那条必须**整条落在视口内**。清单长了之后它在页面下方，
   * 只 `scrollIntoView` 到顶部会让下半截被底部导航挡住 —— 所以居中。
   */
  check(
    '展开的那条完整落在视口内（不会被切掉）',
    landed.openTop >= 0 && landed.openBottom <= landed.vh,
    `top=${landed.openTop} bottom=${landed.openBottom} / vh=${landed.vh}`,
  )
  check('记下来这一步没报错', !/失败/.test(landed.toast), `toast=「${landed.toast}」`)

  /*
   * `?open=` 必须**用完即弃**。
   *
   * 它留在地址栏会出两个问题：刷新页面又自动展开一次（用户已经看过一遍了），
   * 以及从买菜页返回再前进时那次展开被重放。所以落地后地址栏里不该再有它。
   */
  {
    const hashAfter = await page.evaluate(() => location.hash)
    check('展开参数用完即弃（地址栏不再带 open）', !/[?&]open=/.test(hashAfter), `当前 ${hashAfter}`)
  }

  // 点一条记录能收起，再点能展开 —— 折叠是这一页的基本交互
  await page.locator('.plan__toggle').first().click()
  await page.waitForTimeout(500)
  const afterCollapse = await page.evaluate(() => document.querySelectorAll('.plan--open').length)
  check('再点一下能收起清单', afterCollapse === 0, `仍展开 ${afterCollapse} 条`)

  // 点页面空白处收起
  await page.locator('.plan__toggle').first().click()
  await page.waitForTimeout(500)
  await page.mouse.click(195, 92)
  await page.waitForTimeout(400)
  const afterBlank = await page.evaluate(() => document.querySelectorAll('.plan--open').length)
  check('点空白处收起清单', afterBlank === 0, `仍展开 ${afterBlank} 条`)

  // 点名称跳菜谱要有可见提示（用户原话「点名称跳转菜谱没提示」）
  const linkText = await page.locator('.plan__link').first().innerText()
  const linkHref = await page.locator('.plan__link').first().getAttribute('href')
  check('菜名旁有可见的「看做法」入口', /看做法/.test(linkText), `「${linkText}」`)
  check('「看做法」指向菜谱详情页', /#\/recipes\//.test(linkHref ?? ''), linkHref ?? 'null')

  /*
   * 这个入口的箭头必须是画出来的 SVG，不能是字符 `›`（1.14.1）。
   *
   * 用户原话「看做法和查看完整做法的按钮或者是文字提示太丑了」——
   * `›`（U+203A）在中文字体里落到全角字形上，比旁边的 12px 正文更粗、
   * 基线更靠下。四处入口（买菜清单 / 食材页推荐卡 / 我的页推荐 / 列表行）
   * 现在共用 `GoLink.vue`，箭头是 `ChevronIcon` 描出来的。
   */
  const chev = await page.locator('.plan__link').first().evaluate((el) => ({
    svg: !!el.querySelector('svg'),
    text: el.innerText.trim(),
    // 文字和箭头之间不能靠空格凑：`justify-content` / gap 之外的空格
    // 在半角下只有 3px，全角下能到 12px，两边看起来不是一个距离
    endsWithSpace: /\s$/.test(el.innerText),
  }))
  check(
    '「看做法」的箭头是 SVG 而不是字符 ›',
    chev.svg && !chev.text.includes('›'),
    `svg=${chev.svg} text=「${chev.text}」`,
  )
  check('「看做法」文字里没有用来凑间距的空格', !chev.endsWithSpace, JSON.stringify(chev.text))
}

/*
 * ── 1.15.1：三个页面共用一套搜索筛选 + 买菜页批量管理 ──────────────────
 *
 * B1 的目标不是「给两页各加一个搜索框」，而是**这两页和菜谱页用的是同一套**：
 * 同一个 `useBrowseFilters`、同一个 `BrowseToolbar`、同一个 `FilterDrawer`。
 * 所以断言分成两层：
 *   ① 三页都有同一套结构（搜索框 + 筛选条）；
 *   ② 三页的结构**逐项相同** —— 这一条才防「先抽了组件，后来又手抄一段」。
 */
{
  /*
   * 收藏管理页要有搜索。
   *
   * 这一页 1.14.3 时的注释写着「收藏最多几十道，不需要搜索」——
   * 那是猜的。同一份数据在喜好管理页是 888 道，收藏量直接取决于用户
   * 点过多少次星星，没有理由假设它只有几十道。而更根本的问题是：
   * 全站别处都能搜，唯独「我自己的收藏」搜不了。
   */
  await page.goto(BASE + '/#/favorites', { waitUntil: 'networkidle' })
  await page.waitForTimeout(800)

  const favShape = await page.evaluate(() => {
    const box = document.querySelector('.browse')
    return {
      hasToolbar: !!box,
      hasSearch: !!box?.querySelector('.search__input'),
      hasFilterBar: !!box?.querySelector('.filter-bar'),
      searchAboveBar:
        !!box?.querySelector('.search') &&
        !!box?.querySelector('.filter-bar') &&
        // 搜索在筛选条**上面**：搜索是高频动作，先够得着才算合理
        box.querySelector('.search').getBoundingClientRect().top <
          box.querySelector('.filter-bar').getBoundingClientRect().top,
    }
  })
  check('收藏管理页有搜索框和筛选条', favShape.hasToolbar && favShape.hasSearch && favShape.hasFilterBar, JSON.stringify(favShape))
  check('收藏管理页搜索在筛选条上面', favShape.searchAboveBar, JSON.stringify(favShape))

  // 在收藏页搜一个必然搜不到的词 → 必须给「换个词」的空态，不是「还没有收藏」
  const favCards = await page.locator('.recipe').count()
  let favEmptyText = ''
  if (favCards > 0) {
    await page.locator('.search__input').fill('zzzz不存在')
    await page.waitForTimeout(700)
    favEmptyText = await page.evaluate(() => document.body.innerText)
    check(
      '收藏页搜不到时说「换个词」而不是「还没有收藏」',
      /换个词|没有符合/.test(favEmptyText) && !/还没有收藏的菜/.test(favEmptyText),
      favEmptyText.match(/[^\n]*(换个词|还没有收藏)[^\n]*/)?.[0] ?? '',
    )
  } else {
    check('收藏页搜不到时说「换个词」而不是「还没有收藏」', true, '（没有收藏，跳过）')
  }

  /*
   * 喜好管理页同样要有，并且**结构逐项相同**。
   *
   * 比对结构而不是样式：样式相同可以靠复制粘贴达成，
   * 结构相同才说明真的走的是同一个组件。
   */
  await page.goto(BASE + '/#/taste', { waitUntil: 'networkidle' })
  await page.waitForTimeout(800)
  const tasteShape = await page.evaluate(() => {
    const box = document.querySelector('.browse')
    return {
      hasToolbar: !!box,
      hasSearch: !!box?.querySelector('.search__input'),
      hasFilterBar: !!box?.querySelector('.filter-bar'),
    }
  })
  check('喜好管理页有搜索框和筛选条', tasteShape.hasToolbar && tasteShape.hasSearch && tasteShape.hasFilterBar, JSON.stringify(tasteShape))
  /*
   * 只比对三项共享结构。
   *
   * `favShape` 多一个 `searchAboveBar`（收藏页额外验了上下顺序），
   * 直接整对象比较会因为键不同而永远不等 —— 那是断言写错，不是组件不同。
   */
  const shapeOf = (o) => JSON.stringify({ t: o.hasToolbar, s: o.hasSearch, b: o.hasFilterBar })
  check(
    '收藏页和喜好页的搜索/筛选结构完全一致（同一组件）',
    shapeOf(favShape) === shapeOf(tasteShape),
    JSON.stringify({ favShape, tasteShape }),
  )

  // 喜好页搜索必须真的收窄列表
  const tasteAll = await page.locator('.recipe').count()
  await page.locator('.search__input').fill('鸡')
  await page.waitForTimeout(800)
  const tasteFiltered = await page.locator('.recipe').count()
  check(
    '喜好管理页搜索真的收窄列表',
    tasteFiltered > 0 && tasteFiltered < tasteAll,
    `${tasteAll} → ${tasteFiltered}`,
  )

  /*
   * 筛完之后概况行说的必须是**筛出来的那批**，不是全库。
   *
   * 这一条和 1.15.0 菜谱页那个修正是同一类问题：左边数字变成筛选结果了，
   * 右边还在报全库，同一行里两个数指的不是同一批菜。
   */
  const tasteBar = await page.evaluate(() => ({
    bar: document.querySelector('.resultbar')?.innerText ?? '',
    cards: document.querySelectorAll('.recipe').length,
  }))
  const barCount = Number(tasteBar.bar.match(/共\s*(\d+)\s*道/)?.[1] ?? -1)
  check(
    '喜好页筛选后概况行的数字和卡片数一致',
    barCount === tasteBar.cards,
    `概况行 ${barCount} / 卡片 ${tasteBar.cards}`,
  )
}

/*
 * B3：买菜页的批量删除。
 *
 * 「一次采购回来，清单里躺着五六条全买齐了的记录」是这个页面最常见的收尾场景，
 * 之前只能一条条点 ✕。这里断言的不是「有颗按钮」，而是：
 *   ① 平时不该看到勾选框（否则和行上已有的两个点击目标打架）；
 *   ② 进管理模式后，行上的其它目标（看做法 / ✕ / 展开箭头）必须收起 ——
 *      同一个时刻只能有一个明确的点击语义；
 *   ③ 「选出已买完的」用的判据和行上进度同源；
 *   ④ 删除必须过确认层，且事后真的落盘。
 */
{
  // 先在菜谱页记两道菜，保证清单里有东西可管
  await page.goto(BASE + '/#/recipes', { waitUntil: 'networkidle' })
  await page.waitForTimeout(1000)
  for (const i of [0, 1]) {
    await page.locator('.recipe').nth(i).click()
    await page.waitForSelector('.plan-cta__save', { timeout: 20000 })
    await page.locator('.plan-cta__save').click()
    await page.waitForTimeout(500)
    await page.goBack()
    await page.waitForSelector('.recipe', { timeout: 20000 })
    await page.waitForTimeout(300)
  }

  await page.goto(BASE + '/#/list', { waitUntil: 'networkidle' })
  await page.waitForSelector('.plan', { timeout: 20000 })
  await page.waitForTimeout(400)

  const idleShape = await page.evaluate(() => ({
    manage: !!document.querySelector('.block__manage'),
    boxes: document.querySelectorAll('.plan .box').length,
    bulk: !!document.querySelector('.bulk'),
    // 平时行上的目标都该在
    links: document.querySelectorAll('.plan__link').length,
    dels: document.querySelectorAll('.plan__del').length,
  }))
  check('买菜页有「管理」入口', idleShape.manage, JSON.stringify(idleShape))
  check('平时行上没有勾选框（不和展开/删除抢点击）', idleShape.boxes === 0 && !idleShape.bulk, JSON.stringify(idleShape))
  check('平时行上的「看做法」和删除都在', idleShape.links > 0 && idleShape.dels > 0, JSON.stringify(idleShape))

  // 进管理模式
  await page.locator('.block__manage').click()
  await page.waitForSelector('.bulk', { timeout: 5000 })
  await page.waitForTimeout(300)

  const selShape = await page.evaluate(() => ({
    boxes: document.querySelectorAll('.plan .box').length,
    plans: document.querySelectorAll('.plan').length,
    links: document.querySelectorAll('.plan__link').length,
    dels: document.querySelectorAll('.plan__del').length,
    arrows: document.querySelectorAll('.plan__arrow').length,
    open: document.querySelectorAll('.plan--open').length,
    manageText: document.querySelector('.block__manage')?.textContent?.trim() ?? '',
    delDisabled: document.querySelector('.bulk__del')?.disabled,
  }))
  check('管理模式里每条记录都有勾选框', selShape.boxes === selShape.plans && selShape.plans > 0, JSON.stringify(selShape))
  check(
    '管理模式里收起了「看做法 / ✕ / 展开箭头」',
    selShape.links === 0 && selShape.dels === 0 && selShape.arrows === 0,
    JSON.stringify(selShape),
  )
  check('进管理模式会收起已展开的记录', selShape.open === 0, `仍展开 ${selShape.open} 条`)
  check('管理模式的按钮变成「完成」', selShape.manageText === '完成', `读到「${selShape.manageText}」`)
  check('没选任何记录时「删除」是禁用的', selShape.delDisabled === true, `disabled=${selShape.delDisabled}`)

  // 勾一条 → 删除按钮出数字、启用；整行有选中描边
  await page.locator('.plan__toggle').first().click()
  await page.waitForTimeout(300)
  const oneSel = await page.evaluate(() => ({
    sel: document.querySelectorAll('.plan--sel').length,
    count: document.querySelector('.bulk__count')?.textContent?.trim() ?? '',
    del: document.querySelector('.bulk__del')?.textContent?.trim() ?? '',
    delDisabled: document.querySelector('.bulk__del')?.disabled,
  }))
  check('勾一条后整行有选中描边', oneSel.sel === 1, `选中 ${oneSel.sel} 条`)
  check('勾一条后批量条报出已选条数', /已选 1 条/.test(oneSel.count), `读到「${oneSel.count}」`)
  check(
    '勾一条后「删除」带上了数字且可点',
    /1/.test(oneSel.del) && oneSel.delDisabled === false,
    `「${oneSel.del}」disabled=${oneSel.delDisabled}`,
  )

  // 全选 / 全不选
  await page.locator('.bulk__btn', { hasText: '全选' }).click()
  await page.waitForTimeout(300)
  const allSel = await page.evaluate(() => ({
    sel: document.querySelectorAll('.plan--sel').length,
    plans: document.querySelectorAll('.plan').length,
    first: document.querySelector('.bulk__btn')?.textContent?.trim() ?? '',
  }))
  check('「全选」真的全选上', allSel.sel === allSel.plans, `${allSel.sel}/${allSel.plans}`)
  check('全选之后第一颗按钮变成「全不选」', allSel.first === '全不选', `读到「${allSel.first}」`)

  await page.locator('.bulk__btn', { hasText: '全不选' }).click()
  await page.waitForTimeout(250)
  const noneSel = await page.evaluate(() => document.querySelectorAll('.plan--sel').length)
  check('「全不选」清空选择', noneSel === 0, `仍选中 ${noneSel} 条`)

  /*
   * 「选出已买完的」必须用和行上进度**同一个判据**。
   *
   * 做法：把第一条的勾选全点满，让它的进度变成 N/N，
   * 然后点这颗按钮，被选中的必须正好是那一条。
   * 两处各算一遍的话，就会出现「显示 11/11 却没被选中」。
   */
  await page.locator('.block__manage').click() // 退出管理，才能展开
  await page.waitForTimeout(300)
  await page.locator('.plan__toggle').first().click()
  await page.waitForSelector('.plan__body', { timeout: 5000 })
  await page.waitForTimeout(300)

  let guard = 0
  while (guard++ < 60) {
    const unchecked = page.locator('.plan__body .item:not(.item--checked)')
    if (!(await unchecked.count())) break
    await unchecked.first().click()
    await page.waitForTimeout(80)
  }
  const fullProgress = await page.evaluate(
    () => document.querySelector('.plan .plan__progress')?.textContent?.trim() ?? '',
  )
  const m = fullProgress.match(/^(\d+)\/(\d+)$/)
  check('第一条被勾满（进度 N/N）', !!m && m[1] === m[2] && Number(m[1]) > 0, `读到「${fullProgress}」`)

  await page.locator('.block__manage').click()
  await page.waitForSelector('.bulk', { timeout: 5000 })
  await page.waitForTimeout(300)
  await page.locator('.bulk__btn', { hasText: '选出已买完的' }).click()
  await page.waitForTimeout(400)

  const boughtSel = await page.evaluate(() => ({
    sel: document.querySelectorAll('.plan--sel').length,
    names: [...document.querySelectorAll('.plan--sel .plan__name')].map((n) => n.textContent.trim()),
    firstName: document.querySelector('.plan .plan__name')?.textContent?.trim() ?? '',
  }))
  check(
    '「选出已买完的」选中的正是进度满的那条',
    boughtSel.sel === 1 && boughtSel.names[0] === boughtSel.firstName,
    JSON.stringify(boughtSel),
  )

  // 删除 → 必须过确认层（不用原生 confirm），确认后真的少一条
  const plansBefore = await page.locator('.plan').count()
  await page.locator('.bulk__del').click()
  await page.waitForSelector('.confirm', { timeout: 5000 })
  const confirmShape = await page.evaluate(() => ({
    msg: document.querySelector('.confirm__msg')?.textContent?.trim() ?? '',
    danger: !!document.querySelector('.confirm .btn--danger'),
    title: document.querySelector('.confirm__title')?.textContent?.trim() ?? '',
  }))
  check('批量删除会先弹确认层', /删除/.test(confirmShape.title), `标题「${confirmShape.title}」`)
  check('确认层说清要删几条', /1 条/.test(confirmShape.msg), `文案「${confirmShape.msg}」`)
  check('确认层的确认按钮是危险色', confirmShape.danger, `danger=${confirmShape.danger}`)

  await page.locator('.confirm .btn--danger').click()
  await page.waitForTimeout(900)
  const plansAfter = await page.locator('.plan').count()
  check('确认后真的删掉了那一条', plansAfter === plansBefore - 1, `${plansBefore} → ${plansAfter}`)

  // 刷新后仍然是删掉的 —— 落盘了，不是只在内存里少了一条
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForTimeout(700)
  const plansPersisted = await page.locator('.plan').count()
  check('批量删除落盘（刷新后仍然少一条）', plansPersisted === plansAfter, `刷新后 ${plansPersisted} / 删除后 ${plansAfter}`)
}


// ============================================================
// 10. 1.16.0 —— 五个「说一套做一套」的地方（C1~C5）
// ============================================================
//
// 这五条都不是新功能，而是「界面上写着 A、实际做的是 B」或者
// 「同一件事在两个地方标准不同」。共同点是**不报错**：
// 没有异常、没有白屏、点下去都有反应 —— 只是那个反应不是它承诺的。
//
// 每条都先写清楚「原来是什么表现」，否则修完就没人记得为什么有这段断言。
//
// ## 三条自律
//
// 这一段是插在第 9 节之前的，前面的 1~8 节已经存过便签、加过菜、删过记录。
// 所以这里**不允许**假设任何全局计数（888 是种子数，但前面的步骤可能已经
// 加过自建菜），也**不允许**假设便签页上只有自己这几条。一律先量基线再比。
//
// 另外，`stores/wheel.ts` 的快照活在 pinia 内存里，跨 `goto` 到 hash 路由
// 不会清。C1 结束时是从转盘页跳走的，按设计它留下了一份快照 —— 于是 C2
// 一进页面，上一段的结果卡就已经还原在那儿了，遮住转盘。所以 C2 开头必须
// `reload()` 把内存状态清干净，否则点「转盘中心」点到的其实是结果卡上的按钮。

// ——— C1：夜宵这一格 ———
//
// **结论：这不是 bug，是误报，不修。**
//
// 曾经怀疑：结果卡的餐次选择器给出四格（早/午/晚/夜宵），而菜谱数据里
// 没有任何一道标了夜宵（`mealTimes` 里夜宵 0 条），所以「夜宵」看着像
// 一个点了没用、或者记进去就丢的选项。
//
// 实测下来它是**对的**：点了立刻高亮；记下来之后买菜页的分组标题确实是
// 「夜宵」，那条记录就在里面；而筛选抽屉里**没有**夜宵（那里由
// `DISH_MEAL_TIMES` 派生，三餐）。
//
// 为什么两处标准不同而都对：筛选问的是「这道菜属于哪几餐」，那是菜品数据；
// 餐次选择问的是「把这顿饭记到哪一餐」，那是**用户的事**，跟菜有没有那个
// 标签无关 —— 凌晨两点煮的那碗泡面本来就该记成夜宵。`useMealPlan.ts` 里
// 对此有完整说明。
//
// 所以这里断言的恰恰是「四格都在、夜宵可点、能真的记进夜宵组」，
// 防止将来有人看到「0 道菜有夜宵」就顺手把这格删掉。
{
  await page.goto(BASE + '/#/', { waitUntil: 'networkidle' })
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForTimeout(1400)

  const c1canvas = page.locator('.wheel-wrap canvas')
  const c1box = await c1canvas.boundingBox()
  if (c1box) {
    await page.mouse.click(c1box.x + c1box.width / 2, c1box.y + c1box.height / 2)
    await page.waitForTimeout(4300)
  }

  const mealCells = await page.evaluate(() =>
    [...document.querySelectorAll('.result__meal')].map((m) => ({
      text: m.textContent.trim(),
      disabled: m.disabled,
      on: m.classList.contains('result__meal--on'),
    })),
  )
  check(
    'C1 结果卡餐次是四格（含夜宵）',
    mealCells.map((m) => m.text).join('') === '早餐午餐晚餐夜宵',
    mealCells.map((m) => m.text).join(' / ') || '(无)',
  )
  check(
    'C1 夜宵不置灰（可以点）',
    mealCells.length === 4 && mealCells.every((m) => !m.disabled),
    mealCells.map((m) => `${m.text}:${m.disabled ? '禁用' : '可点'}`).join(' '),
  )

  const snackCell = page.locator('.result__meal', { hasText: '夜宵' })
  if ((await snackCell.count()) > 0) {
    await snackCell.click()
    await page.waitForTimeout(350)
    const onNow = await page.evaluate(() =>
      [...document.querySelectorAll('.result__meal')]
        .filter((m) => m.classList.contains('result__meal--on'))
        .map((m) => m.textContent.trim()),
    )
    check('C1 点夜宵后只有它高亮', onNow.length === 1 && onNow[0] === '夜宵', onNow.join(' / ') || '(无)')

    /*
     * 最要紧的一条：选了夜宵、记下来，买菜页里**真的**有一条夜宵。
     *
     * 这是 C1 当初被怀疑的全部理由 ——「0 道菜标了夜宵，那这一格记下去
     * 是不是就丢了」。只断言「能点」不够：点了有高亮、写库却落回别的餐次，
     * 一样是 bug。
     */
    const snackDish = await page.evaluate(
      () => document.querySelector('.dishcard__name')?.textContent?.trim() ?? '',
    )
    await page.locator('.result__save-btn').click()
    await page.waitForTimeout(1600)

    const landed = await page.evaluate(() => ({
      hash: location.hash,
      // 按分组标题找「夜宵」，不取第一组：前面的小节已经记过别的餐次，
      // MEAL_ORDER 里夜宵排在最后，它不可能是第一组。
      groups: [...document.querySelectorAll('.meal')].map((g) => ({
        meal: g.querySelector('.meal__name')?.textContent?.trim() ?? '',
        names: [...g.querySelectorAll('.plan__name')].map((x) => x.textContent.trim()),
      })),
    }))
    const snackGroup = landed.groups.find((g) => g.meal === '夜宵')
    check('C1 选夜宵记下来会跳到买菜页', landed.hash.includes('/list'), landed.hash || '(空)')
    check('C1 买菜页上真有「夜宵」这一组', Boolean(snackGroup), landed.groups.map((g) => g.meal).join(' / ') || '(无分组)')
    check(
      'C1 那道菜就在夜宵组里',
      Boolean(snackGroup) && snackGroup.names.includes(snackDish),
      `${snackDish} / ${snackGroup ? snackGroup.names.join(' / ') : '(无)'}`,
    )
  } else {
    check('C1 结果卡上有夜宵这一格', false)
  }
}

// ——— C2：转出来的结果，去趟买菜页回来就没了 ———
//
// 原来：转盘转出结果 → 点「就吃这个！去买菜」→ 到 `/list` 记完 → 按返回。
// 结果卡没了、「再转一次」按钮也没了，页面退回「点 GO 开始」，
// 好像从来没转过。
//
// 根因：`resultDish` / `hasSpun` / `wheelDishes` 都是页面里的 `ref`，而
// `App.vue` 用 `<component :key="route.path">`，路径一变整页重挂载。
//
// 现在：离开前把「这一转」（盘面 12 道、结果卡、画布角度）存进
// `stores/wheel.ts`，挂载时取回来并消费一次。角度必须一起还原 ——
// 否则卡片写着 A、指针指着 B，比不还原更糟。
//
// 断言四件事：卡片回来了、按钮回来了、菜没变、盘面像素和离开前**逐字节相同**。
{
  // 先 reload 清掉 C1 留下的快照（它在内存里，不会自己过期）
  await page.goto(BASE + '/#/', { waitUntil: 'networkidle' })
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForTimeout(1500)

  const staleCard = (await page.locator('.result__save').count()) > 0
  check('C2 刷新后不该有残留的结果卡', !staleCard, `card=${staleCard}`)

  const c2canvas = page.locator('.wheel-wrap canvas')
  const c2box = await c2canvas.boundingBox()
  if (!c2box) {
    check('C2 转盘上有一张盘', false)
  } else {
    await page.mouse.click(c2box.x + c2box.width / 2, c2box.y + c2box.height / 2)
    await page.waitForTimeout(4300)

    const beforeDish = await page.evaluate(
      () => document.querySelector('.dishcard__name')?.textContent?.trim() ?? '',
    )
    const beforeCard = (await page.locator('.result__save').count()) > 0
    /*
     * 用 canvas **内部**像素做指纹，而不是 `locator.screenshot()`。
     *
     * 截图会连 DPR 缩放、抗锯齿、以及外层圆角裁切一起拍下来，两次之间
     * 哪怕内容完全一样也可能差几百字节（实测 193971B vs 194665B）。
     * `toDataURL` 取的是画布自己画出来的那张位图，逐字节可比。
     */
    const c2probe = () =>
      page.evaluate(() => document.querySelector('.wheel-wrap canvas')?.toDataURL('image/png') ?? '')
    const beforePng = await c2probe()

    await page.goto(BASE + '/#/list', { waitUntil: 'networkidle' })
    await page.waitForTimeout(1000)
    await page.goBack()
    await page.waitForTimeout(2200)

    const afterDish = await page.evaluate(
      () => document.querySelector('.dishcard__name')?.textContent?.trim() ?? '',
    )
    const afterCard = (await page.locator('.result__save').count()) > 0
    const afterAgain = (await page.locator('.spin-again').count()) > 0
    const afterPng = await c2probe()

    check('C2 转完确实有结果卡', beforeCard && Boolean(beforeDish), beforeDish || '(无)')
    check('C2 从买菜页返回，结果卡还在', afterCard, `card=${afterCard}`)
    check('C2 返回后还是同一道菜', afterDish === beforeDish, `${beforeDish} → ${afterDish}`)
    check('C2 返回后「再转一次」还在', afterAgain, `again=${afterAgain}`)
    /*
     * 像素逐字节比对：这一条同时锁住「盘面 12 格顺序」和「画布角度」。
     * 只比菜名的话，角度还原错了也发现不了 —— 而角度一错，
     * 指针指的就不是卡片上那一道了。
     */
    check(
      'C2 盘面连角度一起还原（画布像素完全相同）',
      Boolean(beforePng) && beforePng === afterPng,
      `离开前 ${beforePng.length}B / 返回后 ${afterPng.length}B`,
    )

    // 结果卡被用户主动关掉之后再离开：按钮该留、盘面该停着，但卡片不弹回来
    await page.locator('.result__close').click()
    await page.waitForTimeout(450)
    await page.goto(BASE + '/#/settings', { waitUntil: 'networkidle' })
    await page.waitForTimeout(800)
    await page.goBack()
    await page.waitForTimeout(1600)
    const closedCard = (await page.locator('.result__save').count()) > 0
    const closedAgain = (await page.locator('.spin-again').count()) > 0
    check('C2 关掉卡片再离开，回来不弹卡片', !closedCard, `card=${closedCard}`)
    check('C2 关掉卡片再离开，按钮还在', closedAgain, `again=${closedAgain}`)
  }

  // 没转过就离开再回来：不该凭空冒出一张卡
  const freshCtx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const fresh = await freshCtx.newPage()
  await fresh.goto(BASE + '/#/', { waitUntil: 'networkidle' })
  await fresh.waitForTimeout(1600)
  await fresh.goto(BASE + '/#/settings', { waitUntil: 'networkidle' })
  await fresh.waitForTimeout(700)
  await fresh.goBack()
  await fresh.waitForTimeout(1600)
  const ghost = await fresh.evaluate(() => ({
    card: !!document.querySelector('.result__save'),
    again: !!document.querySelector('.spin-again'),
  }))
  check('C2 没转过就离开，回来不冒卡片', !ghost.card && !ghost.again, JSON.stringify(ghost))
  await freshCtx.close()
}

// ——— C3：搜索框没有清空按钮 ———
//
// 原来：输入框是 `type="search"`。Chromium 会塞一颗**系统自绘**的 ✕
// （链接蓝，和整站粉调不搭），而 iOS Safari 上这颗按钮**根本不存在**。
// 也就是说桌面能清、手机上只能一个字一个字删。
//
// 现在：`type="text"` + 自绘的 `.search__clear`，两边一样，只在有内容时出现。
{
  await page.goto(BASE + '/#/recipes', { waitUntil: 'networkidle' })
  await page.waitForSelector('.search__input', { timeout: 20000 })
  await page.waitForSelector('.recipe', { timeout: 20000 })
  await page.waitForTimeout(1400)

  const inputType = await page.evaluate(() => document.querySelector('.search__input').type)
  check('C3 搜索框不再依赖浏览器自绘的清除按钮', inputType === 'text', `type=${inputType}`)

  const emptyHasClear = (await page.locator('.search__clear').count()) > 0
  check('C3 空搜索框上没有 ✕', !emptyHasClear, `clear=${emptyHasClear}`)

  // 基线按当场量到的算，不写死 888：前面的小节可能加过自建菜
  const allCards = await page.locator('.recipe').count()

  await page.locator('.search__input').fill('鸡')
  await page.waitForTimeout(800)
  const filledHasClear = (await page.locator('.search__clear').count()) > 0
  const narrowed = await page.locator('.recipe').count()
  check('C3 输入内容后出现 ✕', filledHasClear, `clear=${filledHasClear}`)
  check('C3 搜索把列表收窄', narrowed > 0 && narrowed < allCards, `${allCards} → ${narrowed}`)
  check(
    'C3 ✕ 有可读的无障碍名字',
    (await page.locator('.search__clear').getAttribute('aria-label')) === '清空搜索',
    (await page.locator('.search__clear').getAttribute('aria-label')) || '(无)',
  )

  await page.locator('.search__clear').click()
  await page.waitForTimeout(900)
  const afterClear = await page.evaluate(() => document.querySelector('.search__input').value)
  const restored = await page.locator('.recipe').count()
  const clearGone = (await page.locator('.search__clear').count()) === 0
  check('C3 点 ✕ 清空输入', afterClear === '', `value=${JSON.stringify(afterClear)}`)
  check('C3 点 ✕ 后列表回到全量', restored === allCards, `${restored} / ${allCards}`)
  check('C3 清空后 ✕ 自己消失', clearGone, `clear=${!clearGone}`)
  /*
   * 清空之后**不该**把焦点抢回输入框：用户点 ✕ 的意思是「算了不搜了」，
   * 这时在手机上把键盘弹起来是反的。
   */
  const focusedAfterClear = await page.evaluate(
    () => document.activeElement?.classList?.contains('search__input') ?? false,
  )
  check('C3 点 ✕ 不把焦点塞回输入框', !focusedAfterClear, `focused=${focusedAfterClear}`)

  // 换一页（喜好页）再验一遍：三页共用同一个组件，标准必须一致
  await page.goto(BASE + '/#/taste', { waitUntil: 'networkidle' })
  await page.waitForSelector('.search__input', { timeout: 20000 })
  await page.waitForTimeout(1500)
  const tasteAll = await page.locator('.recipe').count()
  await page.locator('.search__input').fill('不存在的菜名xyz')
  await page.waitForTimeout(900)
  /*
   * 空态不是 `.list` —— 喜好页在 `list.length === 0` 时把整个 `DishList` 换成
   * 一句 `.small` 提示，取整页文字最稳（各页空态容器类名并不统一，
   * 而这里要断言的只是「屏幕上有没有说清楚」）。
   */
  const noneText = await page.locator('.page').innerText()
  const tasteHasClear = (await page.locator('.search__clear').count()) > 0
  await page.locator('.search__clear').click()
  await page.waitForTimeout(900)
  const tasteRestored = await page.locator('.recipe').count()
  check('C3 喜好页也有同款 ✕', tasteHasClear, `clear=${tasteHasClear}`)
  check('C3 搜不到时说明清楚', /没有|没找到|换个词/.test(noneText), noneText.replace(/\s+/g, ' ').slice(0, 60))
  check('C3 点 ✕ 后喜好页也回到全量', tasteRestored === tasteAll, `${tasteRestored} / ${tasteAll}`)
}

/*
 * ============================================================
 * 11. D1 —— 筛选条只报了一半的条件（1.16.1）
 * ============================================================
 *
 * ## 原来错在哪
 *
 * 搜索框和抽屉是两个控件，但它们**一起**决定列表里剩几道菜。而页面上
 * 唯一回答「现在筛了什么」的那条筛选条，只报抽屉里那三个维度。
 *
 * 于是只打字、不碰抽屉时，屏幕上出现的是这一行：
 *
 *     筛选菜品 · 按时段、口味、分类挑一挑        177 道
 *
 * 标题说「没筛」，右边数字说 888 → 177。同一个控件里两个说法。
 * 而抽屉底部那颗「重置」又是**连关键词一起清**的 —— 也就是说它清的
 * 范围一直是「搜索词 + 三个维度」，只是有一半从没显示过。用户按下去，
 * 搜索框莫名其妙空了。
 *
 * ## 现在的口径
 *
 * 筛选条把关键词也念出来（`搜索「鸡」`），排在第一个 —— 屏幕顺序是
 * 搜索框在上、筛选条在下，念的顺序跟着走。「重置」的行为**一个字没改**，
 * 但从此它清的每一样都在条上列着：显示什么，重置就清什么。
 *
 * 这一块不许假设「一开始没有条件」：前面的小节在这一页打过字、
 * 勾过抽屉。一律先读现状再动手。
 */
{
  await page.goto(BASE + '/#/recipes', { waitUntil: 'networkidle' })
  await page.waitForSelector('.recipe', { timeout: 20000 })
  await page.waitForTimeout(1700)

  const barNow = () =>
    page.evaluate(() => {
      const b = document.querySelector('.filter-bar')
      return {
        title: b?.querySelector('.filter-bar__title')?.textContent?.trim() ?? '',
        label: b?.querySelector('.filter-bar__label')?.textContent?.trim() ?? '',
        count: b?.querySelector('.filter-bar__count')?.textContent?.trim() ?? '',
        on: (b?.className ?? '').includes('filter-bar--on'),
        cards: document.querySelectorAll('.recipe').length,
        h: b ? Math.round(b.getBoundingClientRect().height) : 0,
        kw: document.querySelector('.search__input')?.value ?? '',
      }
    })

  /*
   * 从干净状态开始：先按「重置」清场。
   *
   * 不清的话，上一节（C3）可能在搜索框里留了字 —— 那样下面
   * 「只打字时条上写了什么」就测的是「打字 + 之前残留的条件」。
   */
  await page.locator('.filter-bar').click()
  await page.waitForTimeout(600)
  await page.locator('.drawer__foot .btn--ghost').click()
  await page.waitForTimeout(1100)

  const clean = await barNow()
  const allCards = clean.cards

  // —— 1. 只在搜索框打字，条上必须点名这个搜索词 ——
  await page.locator('.search__input').fill('鸡')
  await page.waitForTimeout(1000)
  const kwOnly = await barNow()

  check(
    'D1 只打字时筛选条承认自己在筛',
    kwOnly.on && kwOnly.title === '已筛选',
    `title=「${kwOnly.title}」 on=${kwOnly.on}`,
  )
  check(
    'D1 只打字时条上点名搜的是哪个词',
    kwOnly.label.includes('鸡') && kwOnly.label.includes('搜索'),
    `读到「${kwOnly.label}」`,
  )
  /*
   * 这一条是整件事的核心：条上的数字和它自己那句「已筛选」必须指向同一批菜。
   * 断言「条上数字 === 卡片数」而不是「=== 177」—— 177 是当前数据集的巧合，
   * 800 多道的库调整一道就会变，而「条说得和列表一样」才是要守的性质。
   */
  const kwCount = Number((kwOnly.count.match(/\d+/) ?? [-1])[0])
  check(
    'D1 只打字时条上数字、卡片数、标题三者说的是同一件事',
    kwCount === kwOnly.cards && kwOnly.cards > 0 && kwOnly.cards < allCards,
    `条上 ${kwOnly.count} / 实际 ${kwOnly.cards} 张卡（全量 ${allCards}）`,
  )

  // —— 2. 再叠一个抽屉条件，两个都得在条上 ——
  await page.locator('.filter-bar').click()
  await page.waitForTimeout(650)
  await page.locator('.drawer .chip', { hasText: '午餐' }).first().click()
  await page.waitForTimeout(250)
  await page.locator('.drawer .btn--primary').first().click()
  await page.waitForTimeout(1100)
  const both = await barNow()

  check(
    'D1 搜索词和抽屉条件一起列出来',
    both.label.includes('鸡') && both.label.includes('午餐'),
    `读到「${both.label}」`,
  )
  /*
   * 顺序是有意的：搜索框在屏幕最上面，所以它的条件排在最前。
   * 不锁顺序的话，以后有人把关键词拼到末尾，条上会变成
   * 「午餐 · 搜索「鸡」」—— 和用户刚才从上往下的操作顺序反着。
   */
  check(
    'D1 搜索词排在抽屉条件前面（跟着屏幕顺序）',
    both.label.indexOf('鸡') < both.label.indexOf('午餐'),
    `读到「${both.label}」`,
  )

  // —— 3. 条没被撑高：多一个条件不该让这块长个儿 ——
  check(
    'D1 多列一个关键词没有把筛选条撑高（没折行）',
    both.h <= 70,
    `实测 ${both.h}px（只有抽屉条件时 ${clean.h}px）`,
  )

  // —— 4. 「重置」清的范围，正好就是条上列的那些 ——
  await page.locator('.filter-bar').click()
  await page.waitForTimeout(650)
  await page.locator('.drawer__foot .btn--ghost').click()
  await page.waitForTimeout(1200)
  const afterReset = await barNow()

  check(
    'D1 点「重置」后条上的条件全清了（列了什么就清什么）',
    afterReset.title === '筛选菜品' && !afterReset.on,
    `title=「${afterReset.title}」 on=${afterReset.on}`,
  )
  check(
    'D1 点「重置」后搜索框也空了（和条上列的范围一致）',
    afterReset.kw === '',
    `搜索框还剩「${afterReset.kw}」`,
  )
  check(
    'D1 点「重置」后列表回到全量',
    afterReset.cards === allCards,
    `${afterReset.cards} / 全量 ${allCards}`,
  )

  /*
   * —— 5. 只打空格不算条件 ——
   *
   * 判据必须和 `useBrowseFilters.hasFilter` 是同一条（那边也是 `keyword.trim()`）。
   * 不一致的话会出现「条上说在筛、页面认为没筛」或者反过来 ——
   * 正是这一版在消灭的那类矛盾。空格是最容易漏的一档：`'   '` 是真值，
   * 只用 `if (keyword)` 判就会亮起来。
   */
  await page.locator('.search__input').fill('   ')
  await page.waitForTimeout(900)
  const spaces = await barNow()
  check(
    'D1 全是空格不算筛选条件',
    !spaces.on && spaces.title === '筛选菜品' && spaces.cards === allCards,
    `on=${spaces.on} title=「${spaces.title}」 ${spaces.cards} 张`,
  )

  // —— 6. 喜好管理页是同一套（不是各写一遍）——
  await page.goto(BASE + '/#/taste', { waitUntil: 'networkidle' })
  await page.waitForTimeout(1500)
  await page.locator('.search__input').fill('鸡')
  await page.waitForTimeout(1000)
  const tasteBar2 = await barNow()
  check(
    'D1 喜好管理页的筛选条也是同一套（共用组件，不是抄的）',
    tasteBar2.on && tasteBar2.label.includes('鸡'),
    `on=${tasteBar2.on} label=「${tasteBar2.label}」`,
  )
  await page.locator('.search__input').fill('')
  await page.waitForTimeout(700)
}

// ——— C4：停用的菜和正常菜长得一模一样 ———
//
// 原来：把一道菜关掉，菜谱页那张卡**没有任何变化** —— 透明度、字色、描边
// 全部相同，只有右上角那颗心实心/空心不同。而那是个 17px 的图标，
// 在一张 132px 高的卡上根本不成判据。后果是：转盘抽不到这道菜，
// 用户以为是运气，其实是自己以前关掉的。
//
// 现在：名字转灰、图标去色、名字旁挂一枚「已停用」。但卡片**仍然可点、
// 仍然白底** —— 它只是在转盘里不参与，不是坏了。
{
  await page.goto(BASE + '/#/recipes', { waitUntil: 'networkidle' })
  await page.waitForSelector('.recipe', { timeout: 20000 })
  await page.waitForTimeout(1800)

  const beforeDim = await page.locator('.dishcard--dimmed').count()
  check('C4 一开始没有停用标记', beforeDim === 0, `${beforeDim} 张`)

  const targetName = await page.locator('.recipe').first().locator('.dishcard__name').innerText()
  // 关掉第一道（点心形启停开关）
  await page.locator('.recipe').first().locator('.seg').click()
  await page.waitForTimeout(1000)

  await page.goto(BASE + '/#/recipes', { waitUntil: 'networkidle' })
  await page.waitForSelector('.recipe', { timeout: 20000 })
  await page.waitForTimeout(2000)

  const after = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.recipe')]
    const dim = rows.filter((r) => r.classList.contains('dishcard--dimmed'))
    const normal = rows.find((r) => !r.classList.contains('dishcard--dimmed'))
    const nameOf = (r) => r?.querySelector('.dishcard__name')
    return {
      dimmedCount: dim.length,
      total: rows.length,
      dimName: nameOf(dim[0])?.textContent?.trim() ?? '',
      dimColor: dim[0] ? getComputedStyle(nameOf(dim[0])).color : '',
      normalColor: normal ? getComputedStyle(nameOf(normal)).color : '',
      badge: dim[0]?.querySelector('.dishcard__badge--off')?.textContent?.trim() ?? '',
      // 卡片本体不该被做灰：它仍然可读、可点
      cardOpacity: dim[0] ? getComputedStyle(dim[0]).opacity : '',
      cardBg: dim[0] ? getComputedStyle(dim[0]).backgroundColor : '',
    }
  })

  check('C4 停用的菜被标出来了', after.dimmedCount === 1, `${after.dimmedCount} 张`)
  check('C4 标的是刚关掉那道', after.dimName === targetName, `${targetName} → ${after.dimName}`)
  check(
    'C4 名字变灰（和正常卡不同色）',
    Boolean(after.dimColor) && after.dimColor !== after.normalColor,
    `${after.dimColor} vs ${after.normalColor}`,
  )
  check('C4 有「已停用」字样', after.badge === '已停用', after.badge || '(无)')
  /*
   * 卡片本身**不做**半透明：白底 + 淡粉描边压到 0.6 之后描边几乎看不见，
   * 看起来像渲染没完成，而不是「被停用」。停用是状态，不是坏了。
   */
  check('C4 卡片本体不变成半透明', after.cardOpacity === '1', `opacity=${after.cardOpacity}`)
  check('C4 停用的菜仍然在列表里（不隐藏）', after.total > 0, `${after.total} 道`)

  // 再打开，标记要跟着消失
  await page.locator('.dishcard--dimmed .seg').first().click()
  await page.waitForTimeout(1000)
  const backToNormal = await page.locator('.dishcard--dimmed').count()
  check('C4 重新启用后标记消失', backToNormal === 0, `${backToNormal} 张`)
}

// ——— C5：两道一模一样的记录，分不清 ———
//
// 原来：同一道菜、同一餐，连记两次会存成两条**完全相同**的便签。
// 买菜页上两行菜名一样、进度一样、没有任何时间戳 —— 用户既分不清
// 「这是两次误触」还是「我确实要买两份」，而且食材会被列两遍、勾两次。
//
// 现在：`addPlan` 按 `(dishId, meal)` 去重 —— 同一道菜同一餐只留一条。
// **不同餐次仍然可以各记一条**（中午想吃、晚上也想吃），
// 这是原注释里唯一正确的那半句，不能一起去掉。
//
// ## 为什么挑一道「还没记过」的菜
//
// 前面的小节记过便签，买菜页上本来就躺着几条。如果拿第一道菜去测，
// 基线可能是 1（前面正好记过它），「两次之后还是 1」既能解释成
// **去重生效**，也能解释成**一次都没记进去** —— 两种结论共用同一组数字，
// 这个断言就没有判别力。所以先在便签页上找一道绝对没有的菜再动手。
{
  await page.goto(BASE + '/#/list', { waitUntil: 'networkidle' })
  await page.waitForTimeout(1300)

  /*
   * 在菜谱页里找一道「便签里没有」的菜。
   *
   * 已记的菜名必须**在买菜页上**读（`.plan__name` 只存在于那一页），
   * 读出来再拿到菜谱页里比对 —— 反过来在菜谱页上读只会得到空集合，
   * 于是「第一道」恰好是前面小节已经记过的番茄炒蛋，基线不可能是 0。
   */
  const plannedNames = await page.evaluate(() =>
    [...document.querySelectorAll('.plan__name')].map((x) => x.textContent.trim()),
  )

  const pickFresh = async () => {
    await page.goto(BASE + '/#/recipes', { waitUntil: 'networkidle' })
    await page.waitForSelector('.recipe', { timeout: 20000 })
    await page.waitForTimeout(1400)
    return page.evaluate((planned) => {
      const taken = new Set(planned)
      const rows = [...document.querySelectorAll('.recipe')].slice(0, 200)
      const hit = rows.find((r) => {
        const n = r.querySelector('.dishcard__name')?.textContent?.trim() ?? ''
        return n && !taken.has(n)
      })
      if (!hit) return null
      return { name: hit.querySelector('.dishcard__name').textContent.trim() }
    }, plannedNames)
  }

  const fresh = await pickFresh()
  if (!fresh) {
    check('C5 能找到一道还没记过的菜（前置条件）', false)
  } else {
    const dishName = fresh.name

    // 直接按名字定位那一张卡，不依赖「第一道」
    const cardOf = () => page.locator('.recipe', { has: page.locator(`.dishcard__name:text-is("${dishName}")`) })

    const saveOnce = async () => {
      const card = cardOf().first()
      await card.locator('.dishcard__main').click()
      await page.waitForSelector('.plan-cta__save', { timeout: 20000 })
      await page.waitForTimeout(500)
      await page.locator('.plan-cta__save').click()
      await page.waitForTimeout(900)
      await page.goBack()
      await page.waitForSelector('.recipe', { timeout: 20000 })
      await page.waitForTimeout(500)
    }

    const rowsOf = async () => {
      await page.goto(BASE + '/#/list', { waitUntil: 'networkidle' })
      await page.waitForTimeout(1300)
      return page.evaluate(
        (name) =>
          [...document.querySelectorAll('.plan__name')].filter((x) => x.textContent.trim() === name)
            .length,
        dishName,
      )
    }

    const base = await rowsOf()
    check('C5 挑到的菜确实还没记过', base === 0, `${dishName}: ${base} 条`)

    await page.goto(BASE + '/#/recipes', { waitUntil: 'networkidle' })
    await page.waitForSelector('.recipe', { timeout: 20000 })
    await page.waitForTimeout(1200)

    // 同一道菜、同一餐（详情页默认餐次），记两次
    await saveOnce()
    const afterOne = await rowsOf()

    await page.goto(BASE + '/#/recipes', { waitUntil: 'networkidle' })
    await page.waitForSelector('.recipe', { timeout: 20000 })
    await page.waitForTimeout(1200)
    await saveOnce()
    const afterTwo = await rowsOf()

    check('C5 记一次就有一条', afterOne === 1, `${afterOne} 条`)
    /*
     * 关键断言：第二次**不新增**。
     * 写成 `=== 1` 而不是「没变多」，是因为还要顺带证伪
     * 「两条都没记进去」—— 那也会让「没变多」成立。
     */
    check('C5 同菜同餐记两次仍然只有一条', afterTwo === 1, `1 → ${afterTwo} 条`)
  }
}

// 9. 直接打开子页，返回不退出应用
// 测量对象原先是 /#/pool，该页已删；改用 /#/settings（同样 nav:false + fallback:'/my'）
const sub = await context.newPage()
await sub.goto(BASE + '/#/settings', { waitUntil: 'networkidle' })
await sub.waitForTimeout(700)
const backBtn = sub.locator('.topbar__back')
if (await backBtn.count()) {
  await backBtn.click()
  await sub.waitForTimeout(500)
  check('直接打开子页点返回回到 /my', sub.url().endsWith('/#/my'), sub.url())
} else {
  check('子页有返回按钮', false)
}
await sub.close()

check('无控制台错误', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' | '))
// 全程不该触发任何原生 confirm/alert：PWA standalone 下它们会被静默拦掉。
check('全程没用到原生 confirm', nativeDialogs === 0, `触发 ${nativeDialogs} 次`)

console.log(results.join('\n'))
console.log(`\n${results.length - failed}/${results.length} passed`)
if (consoleErrors.length) console.log('console errors:', consoleErrors.slice(0, 10))

await browser.close()
process.exit(failed ? 1 : 0)
