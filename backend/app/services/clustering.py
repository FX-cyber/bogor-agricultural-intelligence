import numpy as np
import pandas as pd
from sklearn.cluster import KMeans
from sklearn.impute import SimpleImputer
from sklearn.metrics import silhouette_score
from sklearn.preprocessing import StandardScaler
from threadpoolctl import threadpool_limits
from app.services.analytics import production, records, matched_change


def features(rows, filters):
    frame, unit, _ = production(rows, filters)
    frame = frame[frame.geography_level == 'kecamatan']
    year = int(frame.year.max()) if not frame.empty else None
    result = []
    years = sorted(frame.year.dropna().unique().tolist())
    if not years:
        return pd.DataFrame(), unit, year
    for name, group in frame.dropna(subset=['value']).groupby('district'):
        yearly = group.groupby('year').value.sum().reindex(years, fill_value=0).astype(float)
        observed = yearly[yearly > 0]
        if len(observed) < max(3, int(np.ceil(len(years) * .6))):
            continue
        totals = group.groupby('commodity').value.sum()
        total = float(totals.sum())
        shares = (totals / total) if total > 0 else totals
        x = np.asarray(years, dtype=float)
        y = yearly.to_numpy(dtype=float)
        slope = float(np.polyfit(x, y, 1)[0]) if len(x) >= 2 else 0.0
        mean = float(y.mean())
        growth = [(y[i] - y[i-1]) / y[i-1] for i in range(1, len(y)) if y[i-1] > 0]
        result.append({'district': name, 'total_production': total,
                       'average_production': float(group.value.mean()),
                       'active_commodities': int((totals > 0).sum()),
                       'yoy_growth': slope / mean if mean > 0 else np.nan,
                       'production_volatility': float(np.std(growth, ddof=1)) if len(growth) >= 2 else np.nan,
                       'concentration': float((shares ** 2).sum()) if total > 0 else np.nan,
                       'coverage': len(observed) / len(years)})
    return pd.DataFrame(result), unit, year


def cluster(rows, filters):
    frame, unit, year = features(rows, filters)
    unavailable = {'available': False, 'message': 'Data belum mencukupi untuk analisis cluster yang reliabel.',
                   'eligible_districts': len(frame), 'unit': unit, 'year': year}
    if len(frame) < 6:
        return unavailable
    names = ['total_production', 'average_production', 'active_commodities', 'yoy_growth', 'production_volatility', 'concentration', 'coverage']
    names = [n for n in names if frame[n].notna().mean() >= .6 and frame[n].nunique() > 1]
    if len(names) < 2:
        return unavailable
    matrix = StandardScaler().fit_transform(SimpleImputer(strategy='median').fit_transform(frame[names]))
    unique = len(np.unique(matrix, axis=0))
    candidates = []
    with threadpool_limits(limits=1):
        for k in range(2, min(6, len(frame) - 1, unique) + 1):
            model = KMeans(n_clusters=k, n_init=20, random_state=42).fit(matrix)
            if min(np.bincount(model.labels_)) < 2:
                continue
            candidates.append((float(silhouette_score(matrix, model.labels_)), k, model.labels_))
    if not candidates or max(c[0] for c in candidates) <= 0:
        return unavailable
    requested = str(filters.get('cluster_k') or '')
    selected = next((c for c in candidates if str(c[1]) == requested), None)
    score, k, labels = selected or max(candidates, key=lambda x: (x[0], -x[1]))
    frame['cluster'] = labels
    centroids = []
    overall = frame.total_production.median()
    diversity = frame.active_commodities.median()
    for label, group in frame.groupby('cluster'):
        values = {n: float(group[n].mean()) if group[n].notna().any() else None for n in names}
        description = ('Produksi di atas median' if group.total_production.mean() > overall else 'Produksi di bawah/setara median')
        description += '; diversifikasi ' + ('di atas median' if group.active_commodities.mean() > diversity else 'di bawah/setara median')
        centroids.append({'id': int(label), 'name': f'Cluster {chr(65 + label)}',
                          'description': description, 'districts': group.district.tolist(), 'centroid': values})
    return {'available': True, 'k': k, 'silhouette': score, 'features': names, 'unit': unit, 'year': year,
            'points': records(frame), 'clusters': centroids,
            'candidates': [{'k': n, 'silhouette': s} for s, n, _ in candidates],
            'method': '≥60% observed commodity cells; ≥6 districts; median imputation; StandardScaler; k=2..6; minimum 2 members/cluster. Exploratory, not causal.'}
