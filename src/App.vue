<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useRegisterSW } from 'virtual:pwa-register/vue'
import BottomNav from '@/components/BottomNav.vue'
import { useUiStore } from '@/stores'

const route = useRoute()
const ui = useUiStore()

const showNav = computed(() => route.meta.nav === true)
const updateDismissed = ref(false)
const { needRefresh, updateServiceWorker } = useRegisterSW()

/*
 * 换页归零（1.12.0），1.15.0 加了一个例外。
 *
 * 归零本身是对的：从「买菜」点到「菜谱」，当然要从头看。
 *
 * 但 **「返回」也被它一并归零了**，这才是 bug：888 张卡的菜谱页滚到
 * 4000px，点进一道菜看做法、点返回，会回到列表顶部 —— 前面找的位置白找了。
 * 在它眼里「换到新页」和「退回原页」没有区别。
 *
 * 现在让出 `meta.ownScroll` 的页面：那几个长列表页自己用
 * `useScrollMemory` 管位置（滚动时记、挂载后等文档够高再滚回去）。
 * 这里只管其余的页面 —— 各归各的，不会一个滚上去一个拉下来。
 */
watch(
  () => route.fullPath,
  () => {
    if (route.meta.ownScroll !== true) window.scrollTo({ top: 0 })
  },
)

function refreshApp(): void {
  updateServiceWorker(true)
}
</script>

<template>
  <div class="app-shell">
    <router-view v-slot="{ Component }">
      <!--
        key 用 path 而不是 fullPath：fullPath 会把 query 也算进身份，
        于是 /pool?add=1 里 replace 掉 query 时整页重挂载，刚打开的加菜表单被瞬间关掉。
        不同 query 的差异由各页面自己 watch route.query 处理。
      -->
      <component :is="Component" :key="route.path" />
    </router-view>

    <BottomNav v-if="showNav" />

    <transition name="toast">
      <div v-if="ui.toast" class="toast" role="status">{{ ui.toast }}</div>
    </transition>

    <div v-if="needRefresh && !updateDismissed" class="update-banner">
      <span>发现新版本</span>
      <div class="update-banner__actions">
        <button type="button" class="btn btn--primary btn--sm" @click="refreshApp">立即刷新</button>
        <button type="button" class="update-banner__later" @click="updateDismissed = true">稍后</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.app-shell {
  min-height: 100vh;
}

.toast {
  position: fixed;
  left: 50%;
  bottom: calc(var(--nav-height) + var(--safe-bottom) + 78px);
  transform: translateX(-50%);
  background: rgba(58, 47, 51, 0.93);
  color: #fff;
  padding: 10px 18px;
  border-radius: 999px;
  font-size: 13px;
  z-index: 80;
  max-width: 80vw;
  text-align: center;
  pointer-events: none;
}

.toast-enter-active,
.toast-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translate(-50%, 8px);
}

.update-banner {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  max-width: 520px;
  margin: 0 auto;
  background: var(--text);
  color: #fff;
  padding: 10px 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  z-index: 90;
  font-size: 14px;
  border-radius: 0 0 14px 14px;
}

.update-banner__actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.update-banner__later {
  color: #e6d6da;
  font-size: 13px;
  padding: 6px;
}
</style>
