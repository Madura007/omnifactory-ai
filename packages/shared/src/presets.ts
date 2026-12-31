import type { PresetTemplate } from './types.js';
import { SYSTEM_CODES } from './systems.js';

export const PRESETS: PresetTemplate[] = [
  {
    id: 'MTS',
    name: '备货型生产',
    englishName: 'Make-to-Stock (MTS)',
    category: 'production_mode',
    orderEntryPoint: 'ERP',
    description: '以销售预测与安全库存驱动计划补货，注重周转率、批产效率与成本控制。',
    systems: ['ERP', 'SCM', 'APS', 'MES', 'WMS', 'QMS', 'SRM', 'MDM'],
    businessScenario: '适用于标准品、快消品、电子元器件等大批量重复制造企业。',
  },
  {
    id: 'MTO',
    name: '按单生产',
    englishName: 'Make-to-Order (MTO)',
    category: 'production_mode',
    orderEntryPoint: 'CRM',
    description: '客户下单后触发排产、备料与制造执行，核心关注交期承诺与订单全程可查。',
    systems: ['CRM', 'OMS', 'ERP', 'APS', 'MES', 'WMS', 'QMS', 'SRM', 'TMS'],
    businessScenario: '适用于工业设备、定制零部件、线缆及包装等按订单排产企业。',
  },
  {
    id: 'ATO',
    name: '按单装配',
    englishName: 'Assemble-to-Order (ATO)',
    category: 'production_mode',
    orderEntryPoint: 'OMS',
    description: '核心部组件提前备货，接到选配订单后快速总装发运，兼顾交期与个性化。',
    systems: ['CRM', 'OMS', 'PLM', 'ERP', 'APS', 'MES', 'WMS', 'QMS', 'WCS'],
    businessScenario: '适用于服务器、家电、商用车辆、光伏逆变器等模块化总装行业。',
  },
  {
    id: 'ETO',
    name: '按单设计',
    englishName: 'Engineer-to-Order (ETO)',
    category: 'production_mode',
    orderEntryPoint: 'PLM',
    description: '项目制立项并随客户需求迭代图纸与BOM，重点严控工程变更(ECN)生效范围。',
    systems: ['CRM', 'PLM', 'ERP', 'APS', 'SRM', 'MES', 'WMS', 'QMS', 'EAM'],
    businessScenario: '适用于非标自动化、模具、重型装备、船舶与特种机电成套设备。',
  },
  {
    id: 'PROCESS_BATCH',
    name: '流程与批次型',
    englishName: 'Process & Batch Manufacturing',
    category: 'production_mode',
    orderEntryPoint: 'ERP',
    description: '强依赖配方、工艺参数连续采集、实验室质检与正反向全批次谱系追溯。',
    systems: ['ERP', 'APS', 'MES', 'SCADA', 'QMS', 'LIMS', 'WMS', 'EAM', 'MDM'],
    businessScenario: '适用于化工、新能源材料、医药保健、食品饮料与精密冶金企业。',
  },
  {
    id: 'MULTI_PLANT',
    name: '多工厂协同',
    englishName: 'Multi-Plant Collaboration',
    category: 'production_mode',
    orderEntryPoint: 'SCM',
    description: '跨基地共享统一主数据，由供应链计划统筹配额分配、调拨与干线运力。',
    systems: ['MDM', 'SCM', 'OMS', 'ERP', 'APS', 'SRM', 'MES', 'WMS', 'TMS', 'QMS'],
    businessScenario: '适用于集团型制造企业、区域多基地网络协同与全球交付体系。',
  },
  {
    id: 'STAGE_PILOT',
    name: '试点起步阶段',
    englishName: 'Pilot Starter Stage',
    category: 'maturity_stage',
    orderEntryPoint: 'ERP',
    description: '以最小闭环验证车间与仓储透明化，由 ERP 临时兜底主数据、订单与排程主源。',
    systems: ['ERP', 'MES', 'WMS', 'QMS'],
    businessScenario: '适用于首期数字化建设工厂，90天内快速上线见效并保留平滑演进接口。',
  },
  {
    id: 'STAGE_SINGLE_PLANT',
    name: '单厂集成阶段',
    englishName: 'Integrated Single Plant',
    category: 'maturity_stage',
    orderEntryPoint: 'ERP',
    description: '打通单厂计划、执行、质量、设备、供应与物流全链路，消除主要部门信息孤岛。',
    systems: ['MDM', 'ERP', 'APS', 'MES', 'WMS', 'QMS', 'SRM', 'EAM', 'SCADA', 'TMS'],
    businessScenario: '适用于年产值 5-30 亿成长型标杆工厂的深度集成升级阶段。',
  },
  {
    id: 'FULL_SUITE',
    name: '旗舰全栈协同',
    englishName: 'Full-Suite Digital Factory',
    category: 'maturity_stage',
    orderEntryPoint: 'OMS',
    description: '启用全部 16 套系统并激活 AI 跨系统协同中枢，实现零兜底冲突的原生数字工厂。',
    systems: [...SYSTEM_CODES],
    businessScenario: '适用于灯塔工厂、集团级数智化底座与全链路自主闭环运营标杆。',
  },
];

export const PRESET_MAP: Record<string, PresetTemplate> = PRESETS.reduce(
  (acc, preset) => {
    acc[preset.id] = preset;
    return acc;
  },
  {} as Record<string, PresetTemplate>,
);

export function getPresetById(id: string): PresetTemplate | undefined {
  return PRESET_MAP[id];
}
