<template>
  <div v-if="hasTables" class="resource-filter-container">
    <div class="filter-header">
      <div class="search-box">
        <svg class="search-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="11" cy="11" r="8"></circle>
          <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
        </svg>
        <input
          v-model="searchQuery"
          type="text"
          placeholder="Filter this page..."
          aria-label="Filter resources on this page"
          class="filter-input"
          @input="applyFilter"
        />
        <button v-if="searchQuery" class="clear-btn" @click="clearText" aria-label="Clear text" title="Clear text">
          ✕
        </button>
      </div>

      <div class="filter-stats" role="status">
        <span class="count-badge">
          Showing <strong>{{ visibleRows }}</strong> of {{ totalRows }} resources
        </span>
      </div>
    </div>

    <!-- Page-Aware Quick Filter Pills -->
    <div v-if="currentTags.length > 1" class="filter-pills" role="group" aria-label="Quick filters">
      <button
        v-for="tag in currentTags"
        :key="tag"
        :class="['tag-pill', { active: activeTag === tag }]"
        :aria-pressed="activeTag === tag"
        @click="selectTag(tag)"
      >
        {{ tag }}
      </button>
    </div>

    <!-- Empty State Feedback -->
    <div v-if="visibleRows === 0 && totalRows > 0" class="no-results-box">
      <p>
        No resources found<template v-if="searchQuery"> matching "<strong>{{ searchQuery }}</strong>"</template><template v-if="activeTag !== 'All'"> in <strong>{{ activeTag }}</strong></template>
      </p>
      <button class="reset-filter-btn" @click="resetFilter">Reset Filter</button>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted, watch, nextTick } from 'vue'
import { useRoute } from 'vitepress'

const route = useRoute()
const searchQuery = ref('')
const activeTag = ref('All')
const currentTags = ref([])
const totalRows = ref(0)
const visibleRows = ref(0)
const hasTables = ref(false)

// The filter only appears on the pages listed here.
const pageTagMap = {
  'typography': ['All', 'Foundry', 'Bangla', 'Open Source', 'Variable', 'Pairing'],
  'colors-gradients': ['All', 'Palette', 'Gradient', 'Contrast', 'Generator', 'HEX'],
  'icons-logos': ['All', 'SVG', 'Animated', '3D', 'Logos', 'Lottie'],
  'code-frameworks': ['All', 'Tailwind', 'React', 'Vue', 'Svelte', 'CSS', 'Components'],
  'design-tools-ai': ['All', 'Open Source', 'Vector', 'Prototyping', 'Generative', 'Editor'],
  '3d-architecture': ['All', 'Blender', 'Textures', 'PBR', 'Models', 'CAD'],
  'stock-photos': ['All', 'Royalty-Free', 'Public Domain', 'CC0', 'High-Res'],
  'stock-video-music': ['All', 'Video', 'Audio', 'VFX', 'Templates', 'Music'],
  'mockups': ['All', 'Devices', 'Branding', 'PSD', 'Figma', 'Packaging'],
  'marketplaces': ['All', 'Freemium', 'Subscription', 'Vectors', 'Audio'],
  'learning-community': ['All', 'Tutorials', 'Community', 'Courses', 'Accessibility'],
  'design-inspiration': ['All', 'Web', 'UI', 'Portfolios', 'Showcase', 'SaaS'],
  'graphic-brand-inspiration': ['All', 'Branding', 'Identity', 'Posters', 'Typography', 'Studio'],
  'spatial-product-inspiration': ['All', 'Architecture', 'Furniture', 'Lighting', 'Interior'],
  'top-hubs': ['All', 'Free', 'Freemium', 'Ecosystem', 'Foundry'],
  'design-addons': ['All', 'Brushes', 'Textures', 'Photoshop', 'Procreate', 'Affinity', 'Free'],
  'vectors-illustrations': ['All', 'SVG', 'Illustrations', 'Patterns', 'Backgrounds', 'Open Source', 'Free']
}

// Tags whose wording in the tables differs from the button label.
const tagPatterns = {
  'Free': /(?<!not )\bfree\b/i,
  'Animated': /\banimat/i,
  'Prototyping': /\bprototyp/i,
  'Generative': /\bgenerat(ive|e|es|ed|ion)\b|\bAI\b/i,
  'Accessibility': /\baccessib|\ba11y\b/i,
  'Architecture': /\barchitect/i,
  'Lighting': /\b(light|lights|lighting|lamps?|luminaires?)\b/i,
  'Interior': /\binteriors?\b/i,
  'High-Res': /\bhigh[\s-]*(res|resolution|quality)\b/i,
  'Branding': /\bbrand(s|ing)?\b/i,
  'Typography': /\b(typograph|typefaces?\b|fonts?\b)/i
}

// Whole words only, so "AI" does not match "detail". Also accepts
// singular/plural forms and "open-source" for "Open Source".
function patternFor(tag) {
  if (tagPatterns[tag]) return tagPatterns[tag]
  const singular = tag.replace(/(?<=sh)es$|(?<=[a-z])s$/, '')
  return new RegExp(`\\b${singular.replace(/[\s-]+/g, '[\\s-]*')}(e?s)?\\b`, 'i')
}

const getRows = () => [...document.querySelectorAll('.vp-doc table tbody tr')]

// textContent runs cells together ("FigmaFreemium"), which breaks whole-word matching.
const textOf = (row) => [...row.cells].map((cell) => cell.textContent).join(' ')

function initPage() {
  nextTick(() => {
    const pageKey = route.path.replace(/\.html$|\/$/g, '').split('/').pop()
    const rows = pageKey in pageTagMap ? getRows() : []
    hasTables.value = rows.length > 0
    if (!rows.length) return

    // Leave out any tag that has no results on this page.
    currentTags.value = pageTagMap[pageKey].filter(
      (tag) => tag === 'All' || rows.some((row) => patternFor(tag).test(textOf(row)))
    )
    totalRows.value = rows.length
    applyFilter()
  })
}

function selectTag(tag) {
  activeTag.value = activeTag.value === tag ? 'All' : tag
  applyFilter()
}

function clearText() {
  searchQuery.value = ''
  applyFilter()
}

function resetFilter() {
  activeTag.value = 'All'
  clearText()
}

function applyFilter() {
  const query = searchQuery.value.trim().toLowerCase()
  const pattern = activeTag.value === 'All' ? null : patternFor(activeTag.value)
  let count = 0

  for (const row of getRows()) {
    const text = textOf(row)
    const matches = text.toLowerCase().includes(query) && (!pattern || pattern.test(text))
    row.style.display = matches ? '' : 'none'
    if (matches) count++
  }

  // Hide tables whose rows are all hidden
  for (const table of document.querySelectorAll('.vp-doc table')) {
    const hasVisibleRow = table.querySelector('tbody tr:not([style*="display: none"])')
    table.style.display = hasVisibleRow ? '' : 'none'
  }

  visibleRows.value = count
}

onMounted(initPage)

watch(() => route.path, () => {
  searchQuery.value = ''
  activeTag.value = 'All'
  initPage()
})
</script>

<style scoped>
/* Both shades keep white text above the 4.5:1 contrast minimum */
.dark .resource-filter-container {
  --filter-active-bg: var(--vp-c-brand-3);
}

.resource-filter-container {
  --filter-active-bg: var(--vp-c-brand-1);
  margin: 1.5rem 0 2rem;
  padding: 1rem 1.25rem;
  background: var(--vp-c-bg-soft);
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  backdrop-filter: blur(8px);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.08);
  transition: border-color 0.25s ease, box-shadow 0.25s ease;
}

.resource-filter-container:focus-within {
  border-color: var(--vp-c-brand-1);
  box-shadow: 0 6px 20px rgba(139, 92, 246, 0.15);
}

.filter-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 1rem;
  justify-content: space-between;
}

.search-box {
  position: relative;
  flex: 1 1 300px;
  display: flex;
  align-items: center;
}

.search-icon {
  position: absolute;
  left: 0.85rem;
  width: 1.1rem;
  height: 1.1rem;
  color: var(--vp-c-text-2);
  pointer-events: none;
}

.filter-input {
  width: 100%;
  padding: 0.65rem 2.2rem 0.65rem 2.4rem;
  font-size: 0.95rem;
  color: var(--vp-c-text-1);
  background: var(--vp-c-bg);
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  outline: none;
  transition: all 0.2s ease;
}

.filter-input:focus {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-bg);
}

.clear-btn {
  position: absolute;
  right: 0.75rem;
  background: transparent;
  border: none;
  color: var(--vp-c-text-2);
  cursor: pointer;
  font-size: 0.9rem;
  padding: 0.2rem;
  line-height: 1;
}

.clear-btn:hover {
  color: var(--vp-c-brand-1);
}

.filter-stats {
  font-size: 0.85rem;
  color: var(--vp-c-text-2);
}

.count-badge strong {
  color: var(--vp-c-brand-1);
  font-weight: 600;
}

.filter-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-top: 0.85rem;
  padding-top: 0.75rem;
  border-top: 1px dashed var(--vp-c-divider);
}

.tag-pill {
  padding: 0.25rem 0.75rem;
  font-size: 0.8rem;
  font-weight: 500;
  border-radius: 20px;
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg);
  color: var(--vp-c-text-2);
  cursor: pointer;
  transition: all 0.2s ease;
}

.tag-pill:hover {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1);
}

.tag-pill.active {
  background: var(--filter-active-bg);
  border-color: var(--filter-active-bg);
  color: var(--vp-button-brand-text);
}

.no-results-box {
  margin-top: 1rem;
  padding: 1.25rem;
  text-align: center;
  background: var(--vp-c-bg-mute);
  border-radius: 8px;
  border: 1px dashed var(--vp-c-divider);
}

.no-results-box p {
  margin: 0 0 0.5rem;
  color: var(--vp-c-text-2);
  font-size: 0.9rem;
}

.reset-filter-btn {
  padding: 0.35rem 0.85rem;
  font-size: 0.85rem;
  font-weight: 500;
  background: var(--filter-active-bg);
  color: var(--vp-button-brand-text);
  border: none;
  border-radius: 6px;
  cursor: pointer;
  transition: opacity 0.2s ease;
}

.reset-filter-btn:hover {
  opacity: 0.9;
}

@media (max-width: 640px) {
  .filter-header {
    flex-direction: column;
    align-items: stretch;
  }

  /* The 300px flex-basis would become a height in a column layout */
  .search-box {
    flex: none;
  }
}
</style>
