// Internal opportunity card. Three separate axes: scope (from the scan), intent (from behaviour),
// fit (does a built TAWSAM module address the opportunity). Budget is never inferred.

const FIT_AREAS = new Set(['البحث', 'تجربة الجوال', 'الظهور', 'التطبيق', 'المنتجات', 'المشاركة', 'القنوات']);

export function qualify(events, intentSignals = {}) {
  const findings = events.filter((e) => e.type === 'finding').map((e) => e.finding);
  const get = (k) => findings.find((f) => f.key === k);
  const opps = (events.find((e) => e.type === 'opportunities') || {}).all || [];

  const social = get('social') && get('social').value ? Object.keys(get('social').value) : [];
  const scope = {
    channels: social.filter((s) => !['google_maps', 'whatsapp'].includes(s)).length + 1,
    hasApp: Boolean(get('app') && get('app').label === 'confirmed') || social.includes('app_store') || social.includes('google_play'),
    hasStore: Boolean(get('platform') && /سلة|زد|Shopify|WooCommerce/.test(get('platform').value || '')),
    products: get('products') ? get('products').value.length : 0,
    competitorsSeen: get('competitors') && Array.isArray(get('competitors').value) ? get('competitors').value.length : 0,
    multiBranch: Boolean(intentSignals.branches && Number(intentSignals.branches) > 1),
  };
  const scopeLevel = (scope.multiBranch ? 2 : 0) + (scope.channels >= 4 ? 1 : 0) + (scope.hasApp ? 1 : 0) + (scope.hasStore ? 1 : 0);

  const intent = {
    viewedPricing: Boolean(intentSignals.viewedPricing),
    viewedReport: Boolean(intentSignals.viewedReport),
    shared: Boolean(intentSignals.shared),
    startedOrder: Boolean(intentSignals.startedOrder),
    requestedEnterprise: Boolean(intentSignals.requestedEnterprise),
  };
  const intentLevel = (intent.startedOrder || intent.requestedEnterprise ? 3 : 0) + (intent.shared ? 1 : 0) + (intent.viewedPricing ? 1 : 0) + (intent.viewedReport ? 1 : 0);

  const fitting = opps.filter((o) => FIT_AREAS.has(o.area));
  const fit = { opportunities: fitting.map((o) => o.title), level: fitting.length >= 3 ? 'high' : fitting.length >= 1 ? 'medium' : 'low' };

  let recommendedProduct = 'report';
  let reason = 'نطاق محدد وفرصة واضحة: التقرير الاستخباراتي يكفي كخطوة أولى.';
  if (intent.requestedEnterprise || scope.multiBranch || scopeLevel >= 4) {
    recommendedProduct = 'enterprise';
    reason = 'نطاق متعدد الفروع أو القنوات، أو طلب صريح: عرض مؤسسي بعد استكمال متطلبات العميل.';
  } else if (scopeLevel >= 2 && fit.level !== 'low') {
    recommendedProduct = 'setup';
    reason = 'عدة قنوات وفرص قابلة للمتابعة: باقة التأسيس ثم الاشتراك.';
  }

  const priority = intentLevel >= 3 || (intentLevel >= 2 && fit.level === 'high') ? 'high'
    : intentLevel >= 1 || fit.level === 'high' ? 'medium' : 'low';

  return { scope: { ...scope, level: scopeLevel }, intent: { ...intent, level: intentLevel }, fit, recommendedProduct, reason, priority };
}

const PRODUCT_AR = { report: 'التقرير الاستخباراتي', setup: 'باقة التأسيس', enterprise: 'حل مؤسسي' };

export function alertText(lead, card, host) {
  return [
    `فرصة ${card.priority === 'high' ? 'ذات أولوية عالية' : 'جديدة'} من فحص توسام`,
    `النشاط: ${host || '—'}${lead.company ? ` (${lead.company})` : ''}`,
    `القنوات المكتشفة: ${card.scope.channels}${card.scope.hasApp ? ' + تطبيق' : ''}${card.scope.hasStore ? ' + متجر' : ''}`,
    `الفرص: ${card.fit.opportunities.slice(0, 3).join('، ') || '—'}`,
    `النية: ${Object.entries(card.intent).filter(([k, v]) => v === true).map(([k]) => k).join(', ') || '—'}`,
    `التوصية: ${PRODUCT_AR[card.recommendedProduct]} — ${card.reason}`,
    `التواصل: ${lead.email}${lead.role ? ` · ${lead.role}` : ''}`,
    '',
    'تنبيه: النطاق إشارة لحجم العمل وليس دليلًا على الميزانية.',
  ].join('\n');
}
