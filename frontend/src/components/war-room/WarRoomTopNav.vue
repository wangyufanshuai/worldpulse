<template>
  <header class="war-room-topbar">
    <RouterLink to="/" class="war-room-home" aria-label="返回研究档案"><Globe2 :size="20" /></RouterLink>
    <div class="war-room-brand">
      <span class="brand-orbit"><Globe2 :size="25" /></span>
      <span>
        <strong>情景工作台</strong>
        <small>WAR ROOM · {{ WORLDPULSE_VERSION }}</small>
      </span>
    </div>
    <nav class="war-room-tabs" aria-label="War Room 模块">
      <RouterLink v-for="tab in topSections" :key="tab.key" :to="sectionPath(tab.key)" :class="{ active: activeSection === tab.key }" :aria-current="activeSection === tab.key ? 'page' : undefined">
        <component :is="tab.icon" :size="15" /> {{ tab.label }}
      </RouterLink>
    </nav>
    <div class="war-room-status">
      <span class="not-prediction"><AlertTriangle :size="17" /> 不是预测</span>
      <button type="button" class="top-icon-action" aria-label="搜索工作台命令" title="搜索命令（Ctrl / ⌘ K）" aria-keyshortcuts="Control+k Meta+k" data-testid="war-room-command-search-trigger" @click="$emit('open-command-search')"><Search :size="17" /></button>
      <button type="button" class="top-icon-action" aria-label="说明中心" @click="$emit('show-upcoming', '说明中心', '这里将汇总模型边界、数据来源和操作说明。')"><Info :size="17" /></button>
      <RouterLink class="top-icon-action" :to="sectionPath('graph')" aria-label="知识图谱"><BookOpen :size="17" /></RouterLink>
      <RouterLink class="top-icon-action" :to="sectionPath('trust')" aria-label="可信度中心" data-testid="war-room-trust-link"><ShieldCheck :size="17" /></RouterLink>
      <RouterLink class="top-icon-action" :to="sectionPath('evidence')" aria-label="证据中心" data-testid="war-room-evidence-link"><LibraryBig :size="17" /></RouterLink>
      <RouterLink class="top-icon-action" :to="sectionPath('ingestion')" aria-label="接入治理" data-testid="war-room-ingestion-link"><Cable :size="17" /></RouterLink>
      <RouterLink class="top-icon-action" :to="sectionPath('intelligence')" aria-label="持续情报" data-testid="war-room-intelligence-link"><Cable :size="17" /></RouterLink>
      <RouterLink class="top-icon-action" :to="sectionPath('operations')" aria-label="运维中心" data-testid="war-room-operations-link"><ServerCog :size="17" /></RouterLink>
      <RouterLink class="top-icon-action" :to="sectionPath('settings')" aria-label="设置"><Settings :size="17" /></RouterLink>
      <button type="button" class="top-icon-action notification-trigger" aria-label="打开通知" data-testid="war-room-notification-trigger" @click="$emit('open-notifications')"><Bell :size="17" /><b v-if="notificationCount">{{ notificationCount > 99 ? '99+' : notificationCount }}</b></button>
    </div>
  </header>
</template>

<script setup>
import { AlertTriangle, Bell, BookOpen, Cable, Globe2, Info, LibraryBig, Search, ServerCog, Settings, ShieldCheck } from 'lucide-vue-next'
import { WORLDPULSE_VERSION } from '../../version'

defineProps({
  activeSection: { type: String, required: true },
  sectionPath: { type: Function, required: true },
  topSections: { type: Array, required: true },
  notificationCount: { type: Number, default: 0 }
})

defineEmits(['open-command-search', 'show-upcoming', 'open-notifications'])
</script>
