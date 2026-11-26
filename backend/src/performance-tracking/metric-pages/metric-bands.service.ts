import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PerformanceMetricBand } from './performance-metric-band.entity';
import { BANDED_METRICS, Bands, PageMetric, seedBands } from './metric-catalog';
import { PerMetricBands } from '../scorecard/scoring';

// CC-009 Part B: the per-metric bands of a tenant. A banded metric with no
// row gets its seed from the shared lists (same score as before).
@Injectable()
export class MetricBandsService {
  constructor(@InjectRepository(PerformanceMetricBand) private readonly repo: Repository<PerformanceMetricBand>) {}

  async all(tenantId: number, shared: { percentBands: number[]; breachBands: number[] }): Promise<PerMetricBands> {
    const rows = await this.repo.find({ where: { tenantId } });
    const out: PerMetricBands = {};
    for (const m of BANDED_METRICS) {
      const row = rows.find((r) => r.metric === m);
      out[m] = row ? (row.bands as Bands) : seedBands(m as PageMetric, shared);
    }
    return out;
  }

  async row(tenantId: number, metric: string) {
    return this.repo.findOne({ where: { tenantId, metric } });
  }

  async save(tenantId: number, metric: string, bands: Bands, userId: number) {
    await this.repo.upsert({ tenantId, metric, bands, updatedByUserId: userId }, ['tenantId', 'metric']);
  }
}
