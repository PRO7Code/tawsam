// Rule-based opportunities. Every opportunity cites the finding ids it rests on.
// Weights are explicit so the ranking is explainable (no hidden scoring).

const RULES = [
  {
    id: 'no_description', weight: 7, area: 'البحث',
    when: (f) => f.meta && f.meta.label === 'confirmed' && !f.meta.value.description,
    title: 'الصفحة الرئيسية بلا وصف للبحث',
    why: 'بدون وصف يكتب Google مقتطفًا عشوائيًا من الصفحة، فيقل وضوح النشاط في نتائج البحث.',
    evidence: ['meta'],
  },
  {
    id: 'weak_title', weight: 5, area: 'البحث',
    when: (f) => f.meta && f.meta.label === 'confirmed' && (!f.meta.value.title || f.meta.value.title.length < 15),
    title: 'عنوان الصفحة قصير أو غائب',
    why: 'العنوان أول ما يراه الباحث، وعنوان قصير لا يذكر النشاط والمدينة يضعف الظهور.',
    evidence: ['meta'],
  },
  {
    id: 'slow_mobile', weight: 9, area: 'تجربة الجوال',
    when: (f) => f.psi && f.psi.label === 'confirmed' && f.psi.value.score != null && f.psi.value.score < 50,
    title: 'الموقع بطيء على الجوال',
    why: 'أداء الجوال منخفض في قياس Google، وأغلب الزيارات في السعودية من الجوال.',
    evidence: ['psi'],
  },
  {
    id: 'no_local_schema', weight: 6, area: 'البحث',
    when: (f) => f.schema && f.schema.label === 'confirmed'
      && !f.schema.value.types.some((t) => /Organization|LocalBusiness|Store|Restaurant|CafeOrCoffeeShop/i.test(t)),
    title: 'لا توجد بيانات منظمة تعرّف النشاط',
    why: 'البيانات المنظمة تساعد Google على فهم اسم النشاط وموقعه وتواصله.',
    evidence: ['schema'],
  },
  {
    id: 'products_no_schema', weight: 6, area: 'المنتجات',
    when: (f) => f.schema && f.schema.label === 'confirmed' && f.platform && /سلة|زد|Shopify|WooCommerce/.test(f.platform.value || '')
      && !f.schema.value.types.includes('Product'),
    title: 'منتجات المتجر بلا بيانات منظمة',
    why: 'بدون بيانات المنتج لا تظهر الأسعار والتوفر في نتائج البحث.',
    evidence: ['schema', 'platform'],
  },
  {
    id: 'no_sitemap', weight: 4, area: 'البحث',
    when: (f) => f.sitemap && f.sitemap.label === 'unavailable',
    title: 'لم نجد خريطة موقع',
    why: 'خريطة الموقع تسرّع اكتشاف الصفحات الجديدة في البحث.',
    evidence: ['sitemap'],
  },
  {
    id: 'no_og', weight: 3, area: 'المشاركة',
    when: (f) => f.meta && f.meta.label === 'confirmed' && !f.meta.value.ogImage,
    title: 'لا توجد صورة مشاركة',
    why: 'روابط الموقع تظهر بلا صورة عند مشاركتها في واتساب والشبكات.',
    evidence: ['meta'],
  },
  {
    id: 'low_app_rating', weight: 8, area: 'التطبيق',
    when: (f) => f.app && f.app.label === 'confirmed' && f.app.value.rating != null && f.app.value.rating < 4 && (f.app.value.ratingCount || 0) >= 20,
    title: 'تقييم التطبيق أقل من 4',
    why: 'التقييم يظهر قبل التحميل مباشرة، ورفعه من أسرع طرق زيادة التحميلات.',
    evidence: ['app'],
  },
  {
    id: 'not_visible', weight: 9, area: 'الظهور',
    when: (f) => f.visibility && f.visibility.label === 'confirmed' && f.visibility.value.position == null,
    title: 'النشاط لا يظهر في أول نتائج البحث لعبارة قطاعه',
    why: 'من يبحث عن خدمتك يجد منافسيك أولًا.',
    evidence: ['visibility', 'competitors'],
  },
  {
    id: 'keyword_gaps', weight: 8, area: 'الكلمات',
    when: (f) => f.keywords && f.keywords.label === 'confirmed' && f.keywords.value.gaps.length > 0,
    title: 'منافسون يظهرون في عبارات لا تظهر فيها',
    why: 'في بعض العبارات التي اخترتها يجد الباحث منافسيك في أول النتائج ولا يجدك.',
    evidence: ['keywords', 'competitors'],
  },
  {
    id: 'price_above_market', weight: 5, area: 'الأسعار',
    when: (f) => f.prices && Array.isArray(f.prices.value)
      && f.prices.value.some((r) => r.own != null && r.stats && r.stats.n >= 3 && r.own > r.stats.median * 1.15),
    title: 'سعر منتج أعلى من وسيط السوق',
    why: 'سعرك لمنتج واحد على الأقل أعلى بأكثر من 15% من وسيط ما يعرضه Google Shopping لمنتجات مشابهة. يحتاج تحققًا من تطابق المنتج.',
    evidence: ['prices', 'products'],
  },
  {
    id: 'no_channels', weight: 3, area: 'القنوات',
    when: (f) => f.social && f.social.label === 'confirmed' && Object.keys(f.social.value).length === 0,
    title: 'الموقع لا يربط بأي قناة تواصل',
    why: 'الزائر لا يجد طريقًا سريعًا للتواصل أو المتابعة.',
    evidence: ['social'],
  },
];

export function rankOpportunities(findings) {
  const byKey = Object.fromEntries(findings.map((f) => [f.key, f]));
  const hits = RULES.filter((r) => {
    try { return r.when(byKey); } catch { return false; }
  }).map((r) => ({
    id: r.id,
    area: r.area,
    title: r.title,
    why: r.why,
    weight: r.weight,
    label: 'estimated',
    evidence: r.evidence.filter((k) => byKey[k]).map((k) => byKey[k].id),
  }));
  hits.sort((a, b) => b.weight - a.weight);
  return hits;
}

// Real values from this scan that a client would track in the Impact room.
export function baselineFrom(findings) {
  const byKey = Object.fromEntries(findings.map((f) => [f.key, f]));
  const out = [];
  if (byKey.psi && byKey.psi.label === 'confirmed' && byKey.psi.value.score != null) {
    out.push({ metric: 'أداء الجوال (Google)', value: byKey.psi.value.score, unit: '/100', source: byKey.psi.source, observedAt: byKey.psi.observedAt });
  }
  if (byKey.app && byKey.app.label === 'confirmed' && byKey.app.value.rating != null) {
    out.push({ metric: 'تقييم App Store', value: byKey.app.value.rating, unit: '/5', source: byKey.app.source, observedAt: byKey.app.observedAt });
  }
  if (byKey.visibility && byKey.visibility.label === 'confirmed') {
    out.push({ metric: `الترتيب لعبارة «${byKey.visibility.value.query}»`, value: byKey.visibility.value.position ?? 'خارج أول 10', unit: '', source: byKey.visibility.source, observedAt: byKey.visibility.observedAt });
  }
  if (byKey.keywords && byKey.keywords.label === 'confirmed' && byKey.keywords.value.rows.length) {
    const r = byKey.keywords.value.rows;
    out.push({ metric: 'عبارات تظهر فيها في أول 10', value: `${r.filter((x) => x.own != null).length} من ${r.length}`, unit: '', source: byKey.keywords.source, observedAt: byKey.keywords.observedAt });
  }
  if (byKey.sitemap && byKey.sitemap.label === 'confirmed' && byKey.sitemap.value.urls > 0) {
    out.push({ metric: 'صفحات خريطة الموقع', value: byKey.sitemap.value.urls, unit: 'صفحة', source: byKey.sitemap.source, observedAt: byKey.sitemap.observedAt });
  }
  return out;
}
