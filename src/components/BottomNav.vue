<script setup lang="ts">
/*
 * 5 个 tab：转盘 / 食材 / 菜谱 / 买菜 / 我的。
 *
 * 「买菜」放在菜谱**右边**：前三个是「挑菜」（转盘随机、食材反查、菜谱翻看），
 * 后一个「买菜」是挑完之后的那一步 —— 顺序就跟着这件事本身走，
 * 挑完才去买。放在菜谱左边会把「挑」和「买」两条流程切成交叉的。
 *
 * 名字用「买菜」不用「清单」：用户说「清单不好听」。而且这一页里
 * 上半是「这顿吃什么」便签、下半才是采购清单，「清单」两个字只说了下半页。
 */
const tabs = [
  { to: '/', label: '转盘', icon: '🎯' },
  { to: '/ingredients', label: '食材', icon: '🥕' },
  { to: '/recipes', label: '菜谱', icon: '📖' },
  { to: '/list', label: '买菜', icon: '🧾' },
  { to: '/my', label: '我的', icon: '👤' },
]
</script>

<template>
  <nav class="nav">
    <router-link
      v-for="tab in tabs"
      :key="tab.to"
      :to="tab.to"
      class="nav__item"
      :class="{ 'nav__item--active': $route.path === tab.to }"
    >
      <span class="nav__icon">{{ tab.icon }}</span>
      <span class="nav__label">{{ tab.label }}</span>
    </router-link>
  </nav>
</template>

<style scoped>
/*
 * 顶部两个角是圆的。
 *
 * 用户的原话：「tabbar 左上角和右上角是直角，优化下」。
 * 起因是这块底栏本身是**浮在内容之上的一层**（`position: fixed` + 半透明
 * + `backdrop-filter` 毛玻璃），页面内容从它下面滚过去。直角的话，
 * 左右两条竖边会在屏幕两端各切出一道生硬的断口，看起来像浏览器把这块
 * 裁掉了一条，而不是「内容滑到了一层玻璃下面」。
 *
 * 圆角和站点其它卡片用同一个 `--radius`，不另编一个新数字 ——
 * 底栏就是一张贴在屏幕底边的卡，圆角大小没有理由和别的卡不同。
 *
 * 只圆上面两个角：下面两个角贴在视口底边，本来就看不见，
 * 给它们圆角只会在 iOS 安全区那条横线上透出一丝背景色。
 */
.nav {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  max-width: 520px;
  margin: 0 auto;
  height: calc(var(--nav-height) + var(--safe-bottom));
  padding-bottom: var(--safe-bottom);
  background: rgba(255, 253, 251, 0.94);
  backdrop-filter: blur(14px) saturate(1.4);
  border-top: 1px solid var(--border);
  border-radius: var(--radius) var(--radius) 0 0;
  display: flex;
  z-index: 40;
}

.nav__item {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  color: var(--muted);
  font-size: 11px;
  transition: color 0.15s;
}

.nav__item--active {
  color: var(--primary);
  font-weight: 700;
}

.nav__icon {
  font-size: 19px;
  line-height: 1;
  filter: grayscale(0.45);
  transition: filter 0.15s, transform 0.15s;
}

/* 选中项底下垫一块马卡龙小圆角，让「当前在哪」一眼可见 */
.nav__item--active .nav__icon {
  filter: none;
  transform: translateY(-1px);
  background: var(--primary-soft);
  border-radius: 10px;
  padding: 1px 7px;
}

.nav__label {
  line-height: 1.2;
}
</style>
