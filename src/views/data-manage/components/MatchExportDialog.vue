<template>
  <el-dialog
    :model-value="Boolean(scope)"
    :title="title"
    width="min(460px, 94vw)"
    append-to-body
    :close-on-click-modal="!downloading"
    :close-on-press-escape="!downloading"
    :show-close="!downloading"
    @update:model-value="(value) => !value && $emit('close')"
  >
    <div v-if="preview" class="export-coverage">
      <strong>{{ preview.label }}</strong>
      <span>{{ preview.matches }} 场比赛 · {{ preview.maps }} 张地图</span>
    </div>
    <div v-else class="export-coverage" role="status">{{ error || '正在核对比赛范围…' }}</div>
    <el-radio-group v-model="content" class="export-options" :disabled="downloading" aria-label="导出内容">
      <el-radio value="full" border>包含逐图明细 <small>汇总数据及每张地图的比分、选手和英雄表现</small></el-radio>
      <el-radio value="summary" border>仅综合报表 <small>比赛、战队、选手和英雄的汇总数据</small></el-radio>
    </el-radio-group>
    <template #footer>
      <el-button :disabled="downloading" @click="$emit('close')">取消</el-button>
      <el-button type="primary" :disabled="!preview" :loading="downloading" @click="download"
        >导出 Excel</el-button
      >
    </template>
  </el-dialog>
</template>
<script setup>
import { ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import api from '@/services/api';

const props = defineProps({ scope: Object, title: String });
const emit = defineEmits(['close']);
const content = ref('full'),
  preview = ref(null),
  downloading = ref(false),
  error = ref('');
watch(
  () => props.scope,
  async (scope, previous, onCleanup) => {
    let active = true;
    onCleanup(() => {
      active = false;
    });
    preview.value = null;
    error.value = '';
    content.value = 'full';
    if (!scope) return;
    try {
      const result = await api.previewMatchExport(scope);
      if (active) preview.value = result;
    } catch (err) {
      if (active) error.value = err.response?.data?.error || '读取比赛范围失败';
    }
  },
  { immediate: true }
);

async function download() {
  if (!preview.value || downloading.value) return;
  downloading.value = true;
  try {
    const { matchIds, label, matches, date } = preview.value;
    const blob = await api.exportMatches({ matchIds, content: content.value });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const name = (label || '比赛').replace(/[\\/:*?"<>|]/g, '-');
    link.download =
      [name, matches === 1 ? date : matches + '场', content.value === 'full' ? '含逐图明细' : '综合报表']
        .filter(Boolean)
        .join('_') + '.xlsx';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    emit('close');
  } catch (err) {
    let message = err.response?.data?.error;
    if (err.response?.data instanceof Blob) {
      try {
        message = JSON.parse(await err.response.data.text()).error;
      } catch {
        /* non-JSON response */
      }
    }
    ElMessage.error(message || '导出失败，请重试');
  } finally {
    downloading.value = false;
  }
}
</script>
<style scoped>
.export-coverage {
  display: grid;
  gap: 5px;
  margin-bottom: 16px;
  padding: 10px 14px;
  border-inline-start: 3px solid var(--el-color-primary);
  background: var(--el-fill-color-light);
}
.export-coverage strong {
  color: var(--el-text-color-primary);
}
.export-coverage span,
.export-options small {
  color: var(--el-text-color-secondary);
  font-size: 12px;
}
.export-options {
  display: grid;
  gap: 8px;
}
.export-options :deep(.el-radio) {
  height: auto;
  padding: 9px 12px;
  margin: 0;
}
.export-options small {
  display: block;
  margin-top: 3px;
}
</style>
