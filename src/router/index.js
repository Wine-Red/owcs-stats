import { createRouter, createWebHashHistory, createWebHistory } from 'vue-router';

import { isDisplayPackage } from '../services/packageMode.mjs';
import { assistantManagementEnabled } from '../services/assistantContext';
import apiService from '../services/api';

const routes = [
  {
    path: '/dashboard',
    name: 'Dashboard',
    component: () => import('../views/dashboard/Dashboard.vue')
  },
  {
    path: '/data-manage/:tab?',
    name: 'DataManage',
    component: () => import('../views/data-manage/DataManage.vue')
  },
  ...(assistantManagementEnabled ? [{
    path: '/data-manage/assistant',
    name: 'AssistantAdmin',
    component: () => import('../views/data-manage/AssistantAdmin.vue')
  }] : []),
  {
    path: '/visualize',
    name: 'Visualize',
    component: () => import('../views/visualize/Visualize.vue'),
    meta: {
      analyticsPage: 'visualize_home'
    }
  },
  {
    path: '/visualize/upcoming-match',
    name: 'UpcomingMatchDetail',
    component: () => import('../views/visualize/UpcomingMatchDetail.vue'),
    meta: {
      analyticsPage: 'visualize_upcoming_match_detail'
    }
  },
  {
    path: '/visualize/team-detail',
    name: 'TeamDetail',
    component: () => import('../views/visualize/TeamDetail.vue'),
    meta: {
      analyticsPage: 'visualize_team_detail'
    }
  },
  {
    path: '/visualize/match-detail',
    name: 'MatchDetail',
    component: () => import('../views/visualize/MatchDetail.vue'),
    meta: {
      analyticsPage: 'visualize_match_detail'
    }
  },
  {
    path: '/visualize/player-detail',
    name: 'PlayerDetail',
    component: () => import('../views/visualize/PlayerDetail.vue'),
    meta: {
      analyticsPage: 'visualize_player_detail'
    }
  },
  {
    path: '/analytics',
    name: 'Analytics',
    component: () => import('../views/analytics/Analytics.vue')
  },
  { 
    path: '', 
    redirect: '/visualize' },
];

const router = createRouter({
  history: isDisplayPackage
    ? createWebHashHistory(import.meta.env.BASE_URL)
    : createWebHistory(import.meta.env.BASE_URL),
  routes,
  scrollBehavior(to, from, savedPosition) {
    // Stage tabs replace the query in place; keep the viewer at the stage panel.
    if (to.path === '/visualize' && from.path === to.path && to.hash === from.hash
      && Object.keys({ ...to.query, ...from.query }).every(key => key === 'tournamentStage' || to.query[key] === from.query[key])) return false
    if (to.path === '/visualize') return { left: 0, top: 0 }
    return savedPosition || { left: 0, top: 0 }
  }
});

router.beforeEach(async to => {
  if (to.name !== 'UpcomingMatchDetail') return;
  const seasonId = to.query.seasonId;
  if (typeof seasonId !== 'string' || !/^[1-9]\d*$/.test(seasonId)) {
    return { name: 'Visualize', query: { tab: 'recent' }, replace: true };
  }
  try {
    const config = await apiService.getSeasonVisualConfig(seasonId);
    if (config?.showScheduleAndProgress !== false) return;
  } catch { /* Wait for a confirmed setting before opening a preview. */ }
  return { name: 'Visualize', query: { seasonId, tab: 'recent' }, replace: true };
});

if (isDisplayPackage) {
  router.beforeEach(to => {
    if (!to.path.startsWith('/visualize')) {
      return { path: '/visualize', replace: true };
    }
    return true;
  });
}

export default router;
