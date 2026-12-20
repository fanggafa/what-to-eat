<script setup lang="ts">
import { computed } from 'vue'
import ChevronIcon from '@/components/ChevronIcon.vue'
import { MEAL_LABELS, type MealTime, type WheelFilters } from '@/types'

/*
 * 「筛选菜品」入口条。
 *
 * ## 为什么抽成组件（1.14.3）
 *
 * 用户原话：「转盘页面的筛选菜品挺好，复用一个到菜谱页面」。
 *
 * 这条筛选条原本只长在转盘页上，而菜谱页自己演化出了另一套东西：
 * 两行 chip（分类一行、口味一行），每行还带一个「更多 ▾」折叠区。
 * 同一件事在两个页面上是两种控件、两套代码：
 *
 *   转盘：一条卡片 → 点开抽屉 → 抽屉里三组 chip
 *   菜谱：两行 chip 直接摊在页面上，外加两个「更多」按钮，可变高度 120px
 *
 * 用户对菜谱页那套的原话是「菜谱页面那个筛选项太丑，就不要了」。
 * 所以不是「把菜谱页的改好看点」，而是**删掉它、换成转盘这一条**。
 * 收成一个组件是这件事的前提：两个页面各写一份 `filter-bar` 的话，
 * 下次再改就又分叉了 —— 这正是用户反复说的「尽量使用一套逻辑代码完成」。
 *
 * ## 这一条只负责「显示状态」和「被点开」
 *
 * 抽屉本身、筛选状态、筛选结果都不在这里 —— 由 `FilterDrawer.vue` 和页面负责。
 * 组件只做三件事：说清当前筛了什么、说清池子里有多少道、把点击抛出去。
 *
 * ## 为什么有条件的整条变主色
 *
 * 用户转了半天会忘记自己筛过东西，然后疑惑「怎么老是转出这几道」。
 * 有条件时标题写「已筛选」、第二行摊开条件本身（「午餐 · 香 · 川菜」），
 * 不用点开抽屉就能核对。
 */
const props = withDefaults(
  defineProps<{
    /** 当前筛选条件，只用来显示，不会在这里被改 */
    filters: WheelFilters
    /** 筛完之后池子里有多少道 */
    count: number
    /**
     * 额外的条件文字，接在筛选条件后面的第二行。
     *
     * 转盘页拿它显示「收藏」—— 「只看收藏」不在抽屉里（它换的是池子而不是
     * 加一个条件），但用户看到「已筛选」时得知道池子也被收窄过。
     * 不传就只显示抽屉里那三个维度。
     */
    extraChips?: string[]
    /**
     * 搜索框里的词（1.16.1，D1）。
     *
     * 为什么要传进这条筛选条：搜索框和抽屉是两个控件，但它们**一起**
     * 决定列表里剩几道菜，而这条筛选条是页面上唯一说「现在筛了什么」的地方。
     * 早先它只报抽屉里那三个维度，于是只打字不碰抽屉时，条上写着
     * 「筛选菜品 · 按时段、口味、分类挑一挑 **177 道**」—— 它说「没筛」，
     * 数字却从 888 掉到 177。搜索词是条件，只是没被念出来。
     *
     * 转盘页没有搜索框，不传就是空串。
     */
    keyword?: string
    /** 转盘转动期间禁掉入口（菜谱页不需要，默认 false） */
    disabled?: boolean
    /**
     * 没筛选时第二行说什么。
     *
     * 默认写「按口味、分类、食材挑一挑」，但那句话对菜谱页不准确 ——
     * 菜谱页没有食材维度。让调用方给一句符合自己语境的。
     */
    hint?: string
  }>(),
  {
    extraChips: () => [],
    keyword: '',
    disabled: false,
    hint: '按口味、分类挑一挑',
  },
)

const emit = defineEmits<{ open: [] }>()

/**
 * 当前生效的条件，摊平成一行文字。
 *
 * 顺序跟着**控件在屏幕上的顺序**走：搜索框在最上，然后是这条筛选条自己的
 * 附加条件（转盘页的「收藏」），最后才是抽屉里那三组（时段 → 分类 → 口味，
 * 也就是抽屉里从上往下的顺序）。用户刚从上往下操作完，回来看到的顺序
 * 和操作时一致，不用在脑子里重排一遍。
 *
 * ## 关键词为什么也算一个条件（1.16.1，D1）
 *
 * 这条筛选条是页面上唯一回答「现在筛了什么」的地方。早先它只报抽屉里
 * 那三个维度，于是**只打字、不碰抽屉**时，条上写着「筛选菜品」+ 引导语，
 * 而右边的数字已经从 888 变成了 177 —— 同一个控件里，标题说「没筛」、
 * 数字说「筛了」，用户没法判断该去清哪个。
 *
 * 而抽屉底部那颗「重置」是**连关键词一起清**的（见 `useBrowseFilters`：
 * 只清抽屉的话列表几乎没变，看着像没生效）。所以真正的范围一直是
 * 「搜索词 + 三个维度」，只是有一半没显示出来。现在全摊开：
 * 显示什么，重置就清什么。
 *
 * 空串 / 全是空格不算条件 —— 和 `useBrowseFilters.hasFilter` 同一条判据
 * （那边也是 `keyword.trim()`）。两处必须一致，否则会出现「条上没显示、
 * 页面却认为在筛」或者反过来，这正是这一版要消灭的那类矛盾。
 */
const chips = computed(() => {
  const out: string[] = []
  const kw = props.keyword.trim()
  if (kw) out.push(`搜索「${kw}」`)
  out.push(...props.extraChips)
  const meal = props.filters.mealTime
  if (meal) out.push(MEAL_LABELS[meal as MealTime])
  out.push(...props.filters.categories, ...props.filters.flavors)
  return out
})

const hasFilter = computed(() => chips.value.length > 0)
</script>

<template>
  <button
    type="button"
    class="filter-bar"
    :class="{ 'filter-bar--on': hasFilter, 'filter-bar--busy': disabled }"
    :disabled="disabled"
    :aria-disabled="disabled"
    @click="emit('open')"
  >
    <span class="filter-bar__icon" aria-hidden="true">
      <svg viewBox="0 0 16 16" width="14" height="14">
        <path
          d="M2 4h12M4.5 8h7M6.5 12h3"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
        />
      </svg>
    </span>
    <span class="filter-bar__body">
      <span class="filter-bar__title">{{ hasFilter ? '已筛选' : '筛选菜品' }}</span>
      <span v-if="hasFilter" class="filter-bar__label">{{ chips.join(' · ') }}</span>
      <span v-else class="filter-bar__label">{{ hint }}</span>
    </span>
    <span class="filter-bar__count">{{ count }} 道</span>
    <!--
      箭头朝下而不是朝右：朝右是「跳到另一个页面」，而这里是就地展开抽屉，
      朝下才对得上「从这里拉出来一层」。
    -->
    <ChevronIcon class="filter-bar__arrow" :weight="1.7" />
  </button>
</template>

<style scoped>
/*
 * 早先它就是一行字 + 一个数字 + 一个 `▾`：看不出这是个能点的入口，
 * 也没说清点进去能干什么（「筛选菜品」四个字太笼统）。
 * 现在给它一个漏斗图标 + 两行文字（标题 + 副标题），
 * 读起来像一张「当前筛选状态」的卡片，而不是一条纯文本。
 */
.filter-bar {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  background: var(--card);
  border: 1px solid rgba(249, 185, 200, 0.45);
  border-radius: 16px;
  padding: 10px 12px;
  box-shadow: var(--shadow);
  text-align: left;
  transition: transform 0.12s ease, border-color 0.15s ease, background 0.15s ease;
}

.filter-bar:active {
  transform: scale(0.99);
}

/*
 * 转动期间：整条变灰、去掉按压反馈、光标改成禁用。
 * 不只是 disabled 掉点击 —— 得让用户看得出「现在不能改」，
 * 否则点了没反应会以为是卡住了。
 */
.filter-bar--busy,
.filter-bar--busy:active {
  transform: none;
  opacity: 0.55;
  cursor: not-allowed;
}

.filter-bar--on {
  border-color: rgba(201, 62, 96, 0.3);
  background: linear-gradient(135deg, #fff 0%, #fff5f8 100%);
}

/* 漏斗：方底圆角的小方块，比裸图标更像「按钮的一部分」，也和右侧箭头呼应 */
.filter-bar__icon {
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  border-radius: 9px;
  background: var(--primary-soft);
  color: var(--primary-dark);
}

.filter-bar__body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.filter-bar__title {
  font-size: 13px;
  font-weight: 700;
  color: var(--text);
}

.filter-bar--on .filter-bar__title {
  color: var(--primary-dark);
}

.filter-bar__label {
  font-size: 11px;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.filter-bar--on .filter-bar__label {
  color: var(--ink-soft);
}

.filter-bar__count {
  flex-shrink: 0;
  font-size: 12px;
  font-weight: 600;
  color: var(--primary-dark);
  background: var(--primary-soft);
  border-radius: 999px;
  padding: 3px 9px;
}

.filter-bar__arrow {
  flex-shrink: 0;
  display: block;
  color: var(--muted);
}
</style>
