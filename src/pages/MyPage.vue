<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useDishStore, useUiStore } from '@/stores'
import PageHead from '@/components/PageHead.vue'
import ListRow from '@/components/ListRow.vue'
import DishCard from '@/components/DishCard.vue'
import DishActions from '@/components/DishActions.vue'
import GoLink from '@/components/GoLink.vue'
import { pickRandom } from '@/utils/common'
import { dishIcon, GITHUB_PATH } from '@/utils/dish-icon'
import { mainIngredientNames, stepPreview } from '@/utils/dish-text'
import type { Dish } from '@/types'
import { MEAL_LABELS } from '@/types'

const dishStore = useDishStore()
const ui = useUiStore()

// 构建期常量，见 vite.config.ts 的 define 与 src/env.d.ts 的声明。
const version = __APP_VERSION__

/**
 * 本仓库地址。
 *
 * 写死在这里而不是从 package.json 的 repository 读：那会让 Vite 为了
 * 一个字符串把整个 package.json 打进产物（或者再多一个 define），
 * 而这是一个一辈子不会变的常量。换仓库名要改的是 git remote 和这一行，
 * 两处——但也没有第三处了。
 */
const REPO_URL = 'https://github.com/fanggafa/what-to-eat'

/*
 * 时段问候语。1.12.0 起它**不再是页头标题** —— 页头标题按要求统一成「我的」，
 * 和其余四个 tab 页（食材 / 菜谱 / 买菜 / 转盘）的命名方式对齐。
 *
 * 问候语本身没删：它挪到页头副标题上，仍然在每天的第一次打开时给一句话。
 * 用户的原始要求是「我的是我的」，标题只留页面名，所以这里把
 * 问候语气息（早上好 / 夜深了）和原来的说明句拼在一起当副标题。
 */
const greeting = computed(() => {
  const h = new Date().getHours()
  if (h < 6) return '夜深了，想吃点什么？'
  if (h < 11) return '早上好，今天吃点什么？'
  if (h < 14) return '中午好，今天吃点什么？'
  if (h < 18) return '下午好，今天吃点什么？'
  return '晚上好，今天吃点什么？'
})

onMounted(async () => {
  /*
   * 读失败要让用户知道，不能装作「你有 0 个收藏」。
   *
   * 这页的统计全是 computed 出来的，`load()` 一 reject 就停在空数组上，
   * 页面照样渲染成「0 收藏 / 0 道菜」—— 收藏了几十道菜的用户被告知一无所有，
   * 而且没有任何提示说明这是读取失败。所以失败时给一句 toast。
   */
  try {
    await dishStore.load()
  } catch {
    ui.showToast('数据读取失败，请下拉刷新重试')
  }
  /*
   * 首次推荐必须等数据到手再抽 —— 放在 load 之前会对着空池抽一个 null，
   * 页面就永远停在「暂无推荐」上，看起来像功能坏了。
   * 抽不出来（一道启用的菜都没有）不是错误，模板那边给引导文案。
   */
  rollSuggestion()
})

/* 最近收藏的那道菜；一个都没收时说一句怎么办，而不是留一片空白。 */
const latestFavorite = computed(() => {
  const list = dishStore.favorites
  if (!list.length) return '点卡片上的星收藏'
  return list.length === 1 ? list[0].name : `最近：${list[0].name}`
})

/*
 * 四个计数统一从 store 读，本页不自己推。
 *
 * 原来这里写着 `dishes.length - enabledDishes.length` 算停用数，
 * 菜谱页又照着算了一遍；收藏数也是两处各写一次。同一个数在两处推导，
 * 改了一处就漂 —— 而用户看到的是同一份数据的两个答案。
 */
const { totalCount, enabledCount, disabledCount, favoriteCount } = storeToRefs(dishStore)

/*
 * 收藏占比，用来给收藏卡配一条进度条。
 *
 * 只在有菜的时候算（分母不会是 0）；四舍五入到整数，
 * 99.6% 显示成 100% 没有意义，所以夹在 1~100 之间 —— 收藏了至少一道时
 * 不该出现「0%」这种看起来像没生效的数字。
 */
const favoriteRatio = computed(() => {
  if (!totalCount.value) return 0
  const pct = Math.round((favoriteCount.value / totalCount.value) * 100)
  if (!favoriteCount.value) return 0
  return Math.min(100, Math.max(1, pct))
})

/*
 * ── 今日推荐 ────────────────────────────────────────────────────────────
 *
 * 用户说这页「下半屏一片空白」，要一个「今天不知道吃啥时一键去那页」的出口。
 *
 * ## 为什么用 ref 存而不是 computed
 *
 * 推荐是**一次抽签**，不是一份派生数据。写成 computed 的话，任何一次
 * store 刷新（收藏一道菜、切个启用开关）都会重新算一遍，屏幕上那道菜
 * 会在用户眼皮底下自己换掉 —— 而它并没有让用户「再抽一次」。
 *
 * ## 候选池
 *
 * 和转盘用的是同一个来源 `dishStore.filter()`（内部走 enabledDishes），
 * 所以停用的菜不会被推荐 —— 停用意味着「别给我推这个」。
 * 抽取用已有的 `pickRandom`，不在本页再写一次 Math.random。
 */
const suggestion = ref<Dish | null>(null)

/**
 * 抽一道。`excludeId` 用来避开「再抽一次」时抽回同一道。
 *
 * 只有一道菜时避不开，那就还是它 —— 不能为了「看起来换了」而返回空。
 */
function rollSuggestion(excludeId?: string): void {
  const pool = dishStore.filter({})
  if (!pool.length) {
    suggestion.value = null
    return
  }
  const others = excludeId ? pool.filter((d) => d.id !== excludeId) : pool
  suggestion.value = pickRandom(others.length ? others : pool) ?? null
}

/** 「再抽一道」：换一道，并给一句轻提示（没有可见反馈的按钮像没生效）。 */
function reroll(): void {
  rollSuggestion(suggestion.value?.id)
  if (suggestion.value) ui.showToast(`换成了「${suggestion.value.name}」`)
}

/** 推荐卡上的菜名标签行，和菜谱页卡片同一套口径。 */
const suggestionMeals = computed(() =>
  suggestion.value ? suggestion.value.mealTimes.map((m) => MEAL_LABELS[m]) : [],
)

/**
 * 推荐卡上的图标。
 *
 * `dishIcon` 的第二个参数是食材标签，菜名看不出主料时兜底 ——
 * 和菜谱页 `:icon="dishIcon(recipe.name, recipe.ingredientTags)"` 调用方式一致。
 */
const suggestionIcon = computed(() =>
  suggestion.value ? dishIcon(suggestion.value.name, suggestion.value.ingredientTags) : '',
)

/**
 * 推荐卡的「主要食材」摘要。
 *
 * 传 `suggestion.prep`（一行一项的食材准备）而不是 `ingredientTags`：
 * 标签是 2~4 个字的粗分类（「猪肉」「蔬菜」），底行那一句要回答的是
 * 「这道菜要买什么」，读起来得有具体的东西。切法在 `mainIngredients` 里，
 * 和食材页那张卡同一套 —— 两页的底行必须长得一样。
 */
const suggestionIngredients = computed(() =>
  suggestion.value ? mainIngredientNames(suggestion.value.prep, 3) : [],
)

/**
 * 推荐卡的「前两步做法」。
 *
 * `mode='titles'`：这里的 `steps` 来自详情数据，每段 60~90 字、且 888 道菜
 * 全部以「腌制鸡丁：」这样的小标题开头。只留小标题（「腌制鸡丁 · 准备配料」）
 * 才和食材页那张参考卡一般高 —— 两段正文会把卡撑到 266px。
 * 切法在 `utils/dish-text.ts`，和食材页共用同一个函数，只是形态参数不同。
 */
const suggestionSteps = computed(() =>
  suggestion.value ? stepPreview(suggestion.value.steps, 2, 'titles') : '',
)

/** 卡片上的收藏 / 启停动作变了之后，把新对象塞回 suggestion（组件不拥有数据）。 */
function onSuggestedChanged(fresh: Dish): void {
  suggestion.value = fresh
}
</script>

<template>
  <div class="page">
    <!--
      页面头部统一走 PageHead（1.12.0）。

      这里原本是一块彩色渐变卡片（`.hero`，21px 问候 + 13px 说明），
      而另外三个 tab 页是透明底的标题行 —— 用户的原话是
      「几个页面的都不统一啊」。四页并排看，只有这一页有整块底色，
      于是它看起来像另一个 app 的首页。

      问候语保留为标题：它是这一页真正的 h1，也比「我的」两个字有信息量
      （顺手告诉用户现在几点、该想哪一顿）。变的只是字号和间距 ——
      现在四页的标题都是 22px / 800，副标题 13px / --muted。
    -->
    <!--
      副标题在 1.12.0 缩短了。

      原来写的是「吃这件事，交给运气，也交给你自己。数据只存在这台设备上。」
      —— 三十个字，在 390px 下一行放不下，折行后「上。」孤零零挂在第二行
      （页头因此比别人高 20px，四页并排看就是「没对齐」）。
      而且后半句「数据只存在这台设备上」在设置页已经有一整句更完整的
      「数据只存在这台设备上，不上传、不同步、不联网。」——
      同一句话在项目里说两遍，改一处就会和另一处对不上。
      这里只说「我的」这一页是什么，存储那句留给设置页。
    -->
    <PageHead title="我的" :subtitle="greeting" />

    <!--
      统计卡：1.9.5 从三格改成两格。

      原来第一格是「饮食记录」，跳 /logs。记录功能整体下架之后
      （用户的原话：「记录页没啥用，删掉」），这一格没有去处也没有数据，
      留着就是一个永远显示 0 的死格子。剩下两格如果继续用 `repeat(3, 1fr)`，
      右边会空出一条 —— 所以改成两列，并把卡片做厚一点。

      「厚」体现在三处，都是为了回答「这个数字跟我什么关系」：
        1. 数字放大到 26px，成为视觉主角；
        2. 每个数字配一个图标，扫一眼就知道是什么；
        3. 第三行给**当前状态**而不是重复标签 —— 收藏卡说最近收了哪道，
           候选卡说有几道被停用了。早先用户的原话是
           「作用是啥，要么多显示点，要么去掉，能跳转也行」。
      收藏卡还多一条细进度条：N 个收藏在 M 道菜里占多少，比单纯一个数字有信息量。
    -->
    <section class="stats">
      <!--
        两张卡的落点（1.15.0）。

        用户原话（这一版的开场）：「使用逻辑上有很多问题，帮我优化」。
        最典型的一条：这两张卡原来**都**指向 `/recipes`。点「收藏菜谱 0」
        进的是全部 888 道菜的列表，点「能转的菜 887」进的还是那一页 ——
        数字说的是两件不同的事，落点却是同一个地方，用户点完会以为自己看错了。

        现在各自指向对应的管理页：收藏 → 收藏管理，能转/停用 → 喜好管理。
        那两页正是 1.14.3 为这两个数字建的，卡片的数字和页面的内容这才对得上。
      -->
      <router-link to="/favorites" class="stat card">
        <span class="stat__head">
          <span class="stat__label">收藏菜谱</span>
          <span class="stat__icon" aria-hidden="true">★</span>
        </span>
        <span class="stat__num">{{ favoriteCount }}</span>
        <span class="stat__hint">{{ latestFavorite }}</span>
        <span class="stat__foot">
          <span class="stat__bar">
            <span class="stat__bar-fill" :style="{ width: favoriteRatio + '%' }" />
          </span>
        </span>
      </router-link>

      <router-link to="/taste" class="stat card">
        <span class="stat__head">
          <span class="stat__label">能转的菜</span>
          <span class="stat__icon stat__icon--mint" aria-hidden="true">◎</span>
        </span>
        <span class="stat__num">{{ enabledCount }}</span>
        <span class="stat__hint">{{ disabledCount ? `停用 ${disabledCount} 道` : '全部启用中' }}</span>
        <span class="stat__foot">
          <span class="stat__sub">共 {{ totalCount }} 道</span>
        </span>
      </router-link>
    </section>

    <section class="menu card">
      <!--
        收藏管理 / 喜好管理（1.14.3）。

        用户原话：「菜谱的只看收藏和启停改到我的页面，单做一个功能页面，
        文案分别是收藏管理和喜好管理」。

        放在最上面，是因为它们才是这一页真正的「我的」内容 ——
        收藏了什么、不爱吃什么，都是用户自己攒出来的东西；
        设置和 GitHub 属于「关于这个 App」，排在它们后面才合逻辑。

        hint 写的是**当前状态**（几道、几道），不是功能说明：
        「管理你收藏的菜谱」这类话不提供任何信息，而「12 道」能让用户
        在点进去之前就知道里面有没有东西。
      -->
      <ListRow
        to="/favorites"
        icon="★"
        label="收藏管理"
        :hint="`${favoriteCount} 道`"
      />
      <ListRow
        to="/taste"
        icon="💗"
        label="喜好管理"
        :hint="disabledCount ? `不爱吃 ${disabledCount} 道` : '全部爱吃'"
      />
      <ListRow to="/settings" icon="⚙️" label="设置" hint="安装 · 数据 · 关于" />
      <!--
        GitHub 那一行放在设置下面，因为它本质上是另一条「关于这个 App」的出口。
        用 href 而不是 to：vue-router 只认注册过的路由，站外地址塞进 to 会被
        解析成 `#/https://github.com/...`，点了原地不动。
        图标走 #icon 插槽 —— 没有哪个 emoji 是 GitHub 标志，只能画 SVG。
      -->
      <ListRow
        :href="REPO_URL"
        icon=""
        label="GitHub 源码"
        hint="fanggafa/what-to-eat"
        arrow
      >
        <template #icon>
          <svg class="ghicon" viewBox="0 0 16 16" width="17" height="17" aria-hidden="true">
            <path :d="GITHUB_PATH" fill="currentColor" />
          </svg>
        </template>
      </ListRow>
    </section>

    <!--
      今日推荐。
    
      用户的原话：「我的页面有点单调，看看能不能加点功能优化下」，
      并选了「常吃/随机推荐（今天不知道吃啥时一键转到那页）」。
      加它的直接原因是这一页内容到 368px 就结束了，视口 844px，
      下面一半全是空白。
    
      为什么不是「常吃」而是「今日」：本项目没有记录过「做过哪道菜」，
      「常吃」无从统计 —— 硬凑一个只能拿收藏或分类分布去猜，那是假数据。
      「今天不知道吃啥」抽一道，是现有数据（启用池）真正能回答的问题。
    -->
    <section class="suggest">
      <div class="suggest__head">
        <h2 class="suggest__title">今天吃这个？</h2>
        <button
          v-if="suggestion"
          type="button"
          class="btn btn--soft btn--sm suggest__reroll"
          @click="reroll"
        >
          换一道
        </button>
      </div>

      <!--
        抽不出来时不留白：说明为什么没有、以及怎么让它有。
        「一道菜都没有」和「全都停用了」是两种不同的空，提示也得不同。
      -->
      <div v-if="!suggestion" class="card suggest__empty">
        <p class="suggest__empty-title">
          {{ totalCount ? '没有可推荐的菜' : '还没有菜谱' }}
        </p>
        <p class="suggest__empty-note">
          {{
            totalCount
              ? `全部 ${totalCount} 道菜都停用了，去菜谱页打开几道再回来`
              : '转盘和推荐都从菜谱里抽，先弄几道进来'
          }}
        </p>
        <router-link to="/recipes" class="btn btn--soft btn--sm">去菜谱</router-link>
      </div>

      <!--
        推荐卡用 DishCard 的深色 featured 版本 —— 和食材页「推荐菜品」的第一张
        （最佳匹配）是同一套外观。用户的原话是「今天吃这个的卡片也很丑，
        参考图 3 这个 ui」，图 3 就是那张深色卡。

        复用而不是照着抄一遍，是因为这张卡的每一块（图标底托、菜名 + 徽标、
        糖果标签行、半透明标签配色、深色渐变）本来就都在 DishCard 里。
        抄一份过来的话，将来改「最佳匹配」徽标的颜色，这两处就又走岔了。

        右上角动作位复用 DishActions（星 + 启用开关）。
        注意 DishActions **不传 removable**：这一页不是「整理收藏」的地方，
        点星只该收藏，不该把攒的收藏清掉。

        ## 为什么不整张卡包一层 router-link

        卡片右上角有两个真按钮（收藏星、启用开关）。`<a>` 里套 `<button>`
        是无效嵌套，而且点星时 click 会冒泡到链接上 —— 用户想收藏，
        结果被带进了详情页。所以入口只放在底行右侧那一个 GoLink 上，
        动作位和它互不包含。
      -->
      <DishCard
        v-else
        :name="suggestion.name"
        :icon="suggestionIcon"
        :flavor-tags="suggestion.flavorTags"
        :category-tags="suggestion.categoryTags"
        :meal-labels="suggestionMeals"
        :ingredients="suggestionIngredients"
        :steps="suggestionSteps"
        featured
        class="suggest__card"
      >
        <template #action>
          <DishActions
            :dish="suggestion"
            flat
            @toggled="onSuggestedChanged"
            @favorited="onSuggestedChanged"
          />
        </template>

        <template #foot>
          <GoLink :to="`/recipes/${suggestion.id}`" light>查看完整做法</GoLink>
        </template>
      </DishCard>
    </section>

    <p class="foot">所有数据只保存在这台设备本地，不上传、不同步、不联网推荐。</p>

    <!--
      版本号只在这里出现一次，用小字灰字放在页脚。
      不放在显眼位置：这是生活工具，用户不需要「查版本」；
      但装到手机上之后要能回答「我装的哪一版」，所以必须有。
      值由 vite.config.ts 的 define 从 package.json 注入，源码不硬编码。
    -->
    <p class="version">v{{ version }}</p>
  </div>
</template>

<style scoped>
/*
 * `.hero` / `.hero__greeting` / `.hero__desc` 三个类已删除（1.12.0）。
 *
 * 那是一块 24px 内边距的三色渐变卡，只有这一页有 —— 另外三个 tab 页
 * 都是透明底的标题行。四页并排看只有这页有整块底色，看起来像另一个 app。
 * 现在统一走 `PageHead`。
 */

/*
 * 两列等宽。用 1fr 1fr 而不是 auto-fit minmax：卡片数量是固定的两个，
 * 不需要响应式回退 —— 窄屏上两列仍然放得下（每列约 168px @390px）。
 */
.stats {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin-bottom: 14px;
}

/*
 * 卡片内边距 14 → 16，和 `.menu` 的 16 对齐 —— 一张卡的内边距比它下面的行少 2px，
 * 两张卡并排时左边缘和「设置」卡的图标不在一条竖线上。
 */
.stat {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  padding: 15px 16px 14px;
  text-align: left;
  color: inherit;
  overflow: hidden;
  transition: transform 0.14s ease, box-shadow 0.14s ease;
}

.stat:active {
  transform: scale(0.97);
}

/* 两张卡各取一种糖果色，一眼分得开，又不会像两张彩色海报 */
.stat:nth-child(1) {
  background: linear-gradient(150deg, #fff5f7 0%, #ffffff 72%);
}

.stat:nth-child(2) {
  background: linear-gradient(150deg, #f2fbf6 0%, #ffffff 72%);
}

/*
 * 第一行：「收藏菜谱」标签 + 右端图标。
 *
 * ## 为什么把标签提到数字**上**面（这是这次的重点）
 *
 * 原来的顺序是 图标(绝对定位) → 数字 26px → 标签 12.5px，
 * 数字和标签之间只有 `margin-top: 2px`。26px 的数字行高 28.6px，
 * 叠上 2px 间距，视觉上「0」和「收藏菜谱」是黏在一起的一团：
 * 淡粉色的小字贴着深红色的巨大数字下沿，两个东西被读成一个东西。
 *
 * 更要命的是阅读顺序：先看到「3」，再看到「3 是收藏数」——
 * 用户得先猜这个 3 是什么。标签在上就反过来了：
 * 先知道这格在说什么，再看到值。
 *
 * ## 顺手把 4 种字号收成 3 种
 *
 * 原来 26 / 12.5 / 10.5 / 10.5 挤在 174px 宽的卡里。
 * 12.5 这个半像素字号本身也没有理由（既不是 12 也不是 13），
 * 现在标签 = 12px、提示 = 12px、数字 = 30px。
 */
.stat__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
}

/* 图标从「绝对定位在右上角」改成跟着这一行走，不再压在数字旁边抢位置 */
.stat__icon {
  font-size: 14px;
  color: var(--primary);
  opacity: 0.55;
  line-height: 1;
  flex-shrink: 0;
}

/*
 * 候选卡的图标用薄荷绿，和它那张淡绿的卡面呼应。
 *
 * 两张卡的图标原来都是同一个粉色星星色（★ 和 ◎ 都是 --primary），
 * 而卡面一个是粉渐变、一个是绿渐变 —— 图标和底色对不上。
 */
.stat__icon--mint {
  color: #276341;
  opacity: 0.5;
}

.stat__label {
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-soft);
  letter-spacing: 0.2px;
}

/*
 * 数字：26 → 30px，并且和标签之间留 4px。
 *
 * 30px 是在 174px 宽、内部 142px 可用宽里量出来的上限：
 * 「888」三个数字在 tabular 之前约 57px，再大就会让数字行比标签行更抢眼。
 * `font-variant-numeric: tabular-nums` 让 0/1/8 等宽 ——
 * 收藏数从 9 变 10 时数字块不会横向跳动。
 */
.stat__num {
  font-size: 30px;
  font-weight: 800;
  line-height: 1.05;
  color: var(--primary-dark);
  letter-spacing: -0.6px;
  margin-top: 4px;
  font-variant-numeric: tabular-nums;
}

/*
 * 第三行：当前状态。
 *
 * 两张卡原来这一行颜色不同 —— 收藏卡是 --primary（亮粉），候选卡是
 * --muted（灰）。同样一句「这格现在是什么情况」，一张荧光一张灰，
 * 没有任何理由，并排看就是没对齐的两种强度。现在统一 --muted。
 *
 * 高 16px（12px 字 + 行高），两列宽度有限，长名字靠省略号收尾，
 * 不能换行 —— 一换行两张卡就不等高，下边缘参差。
 */
.stat__hint {
  display: block;
  width: 100%;
  font-size: 12px;
  line-height: 16px;
  height: 16px;
  color: var(--muted);
  margin-top: 6px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/*
 * 卡片最底部那一行（进度条 / 「共 N 道」），固定 16px 高 —— 与上面
 * `.stat__hint` 的行高一致，两张卡的底边才真正齐平。
 *
 * 这一层单独存在是为了让两张卡**底部齐平**：收藏卡放进度条，候选卡放字数，
 * 两者高度相同。早先我把候选卡的字用 `margin-top: -7px` 硬顶上去追进度条，
 * 结果是「全部启用中」和「共 542 道」两行叠在一起糊成一团（实测截图可见）。
 * 现在各占一层同高，不再靠负边距对齐。
 */
.stat__foot {
  display: flex;
  align-items: center;
  width: 100%;
  height: 16px;
  margin-top: 6px;
}

/* 收藏卡专属：占全部菜的比重。3px 的细条，竖直居中对齐 .stat__foot */
.stat__bar {
  display: block;
  width: 100%;
  height: 3px;
  border-radius: 99px;
  background: rgba(201, 62, 96, 0.12);
  overflow: hidden;
}

.stat__bar-fill {
  display: block;
  height: 100%;
  border-radius: 99px;
  background: var(--accent-fill);
  transition: width 0.3s ease;
}

/* 候选卡专属：与进度条同层同高的「共 N 道」说明 */
.stat__sub {
  display: block;
  width: 100%;
  font-size: 12px;
  line-height: 16px;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/*
 * `.menu__row` / `.menu__icon` / `.menu__label` / `.menu__hint` / `.menu__arrow`
 * 五个类已删除（1.12.0）—— 它们和 SettingsPage 的 `.row*` 是同一套东西的
 * 两份实现（min-height 52px、gap 10px、`+` 兄弟 1px 分隔线都逐字一样）。
 * 现在统一走 `ListRow.vue`。
 *
 * `.menu` 留着：它只管卡片内边距（4px 16px），是这一页的排版，
 * 和「一行长什么样」是两件事。
 */
.menu {
  padding: 4px 16px;
  margin-bottom: 14px;
}

/* GitHub 标志：跟着 --ink-soft 走，和它旁边那行字的字重同级，不抢眼 */
.ghicon {
  display: block;
  margin: 0 auto;
  color: var(--ink-soft);
}

/*
 * 今日推荐。
 *
 * 标题行 + 卡片。标题用 13px / --muted，和设置页的 `.group__title` 同一档
 * （全站分区标题就这一个强度，不在这页另立一套）。
 */
.suggest {
  margin-bottom: 16px;
}

.suggest__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 0 4px 8px;
}

.suggest__title {
  font-size: 13px;
  font-weight: 700;
  color: var(--muted);
}

/*
 * 「换一道」：用全局 .btn--soft.btn--sm，但压薄一点。
 * 它挂在标题行右边，52px 高会把这一行撑得比标题本身重 ——
 * 30px 刚好和 13px 标题在同一视觉重心上。
 */
.suggest__reroll {
  padding: 5px 12px;
  font-size: 12px;
  border-radius: 999px;
}

/*
 * 推荐卡就是 DishCard 的深色 featured 版，本页不再给它加任何外壳。
 *
 * 原来这里有一层 `.card`（白底 + 描边 + 阴影）+ 一个 `.suggest__dish`
 * 把内层 DishCard 的边框和圆角抵消掉，再加一条整宽的 `.suggest__go` 底栏。
 * 三层嵌出来的结果是「白卡里套白卡，底下压一条 42px 的粉色横条」——
 * 用户的原话是「今天吃这个的卡片也很丑，参考图 3 这个 ui」。
 *
 * 现在外观全在组件里（和食材页「最佳匹配」那张同一套），这一页只剩一个
 * margin-bottom（由 `.suggest` 负责）。多留一行样式就是多一处走岔的机会。
 */

/* 抽不出推荐时的空态：说明原因 + 一个出口，不留白 */
.suggest__empty {
  padding: 16px 14px;
  text-align: center;
}

.suggest__empty-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--ink-soft);
}

.suggest__empty-note {
  font-size: 12px;
  color: var(--muted);
  line-height: 1.6;
  margin: 4px 0 12px;
}

.foot {
  text-align: center;
  font-size: 12px;
  color: var(--muted);
  line-height: 1.7;
  padding: 8px 16px 0;
}

.version {
  text-align: center;
  font-size: 11px;
  color: var(--muted);
  opacity: 0.72;
  padding: 6px 0 2px;
  letter-spacing: 0.4px;
}
</style>
