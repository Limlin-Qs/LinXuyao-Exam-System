<!-- TASK-024 统一空状态：图标 + 情境化文案 + 可选主操作按钮（无按钮场景只传 description） -->
<template>
  <el-empty :description="description" :image-size="imageSize">
    <el-button v-if="actionText" type="primary" size="small" @click="$emit('action')">{{ actionText }}</el-button>
  </el-empty>
</template>

<script setup lang="ts">
withDefaults(defineProps<{ description: string; actionText?: string; imageSize?: number }>(), { imageSize: 80 });
defineEmits<{ action: [] }>();
</script>
