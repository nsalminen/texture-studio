import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';
import type { PbrResolutionMode } from '../../lib/textureResampler';
import { cmToUnit, formatPhysicalScale, unitToCm } from '../../lib/units';
import type {
  AiPbrMapType,
  MaterialMetadata,
  MaterialRecord,
  PbrMapOrigins,
  PbrMapRefs,
  PbrMapType,
} from '../../types/material';
import type { MeasurementUnit } from '../../types/settings';
import { PbrMapsSection } from './PbrMapsSection';

interface MaterialMapsPanelProps {
  material: MaterialRecord;
  versionId: string;
  preferredUnit: MeasurementUnit;
  diffuseWidth: number;
  diffuseHeight: number;
  pbrMaps?: PbrMapRefs;
  pbrMapOrigins?: PbrMapOrigins;
  hasApiKey: boolean;
  isGeneratingPbr: boolean;
  pbrStatuses: Partial<Record<AiPbrMapType, 'generating' | 'done' | 'error'>>;
  pbrError: string | null;
  onGeneratePbrMaps: (mapTypes: AiPbrMapType[], resolutionMode: PbrResolutionMode) => void;
  onInspectPbrChannel: (channel: PbrMapType) => void;
  onOpenSettings: () => void;
  onUpdate: (patch: { metadata?: MaterialMetadata }) => Promise<void>;
}

export function MaterialMapsPanel({
  material,
  versionId,
  preferredUnit,
  diffuseWidth,
  diffuseHeight,
  pbrMaps,
  pbrMapOrigins,
  hasApiKey,
  isGeneratingPbr,
  pbrStatuses,
  pbrError,
  onGeneratePbrMaps,
  onInspectPbrChannel,
  onOpenSettings,
  onUpdate,
}: MaterialMapsPanelProps) {
  const { t } = useI18n();
  const [metaDraft, setMetaDraft] = useState<MaterialMetadata>(material.metadata);
  const [unit, setUnit] = useState<MeasurementUnit>(preferredUnit);
  const [copiedScale, setCopiedScale] = useState(false);

  useEffect(() => {
    setMetaDraft(material.metadata);
  }, [material.id, material.metadata]);

  useEffect(() => {
    setUnit(preferredUnit);
  }, [preferredUnit]);

  const commitMeta = (nextMeta: MaterialMetadata) => {
    setMetaDraft(nextMeta);
    void onUpdate({ metadata: nextMeta });
  };

  const widthDisplay = cmToUnit(metaDraft.physicalScale.widthCm, unit);
  const heightDisplay = cmToUnit(metaDraft.physicalScale.heightCm, unit);
  const scaleReadout = formatPhysicalScale(
    metaDraft.physicalScale.widthCm,
    metaDraft.physicalScale.heightCm,
    unit
  );

  const handleCopyScale = () => {
    void navigator.clipboard?.writeText(scaleReadout);
    setCopiedScale(true);
    window.setTimeout(() => setCopiedScale(false), 1400);
  };

  return (
    <div className="space-y-4">
      {/* On-Demand PBR Maps Suite (Normal, Roughness, Height + Imported Extras) */}
      <PbrMapsSection
        versionId={versionId}
        pbrMaps={pbrMaps}
        pbrMapOrigins={pbrMapOrigins}
        diffuseWidth={diffuseWidth}
        diffuseHeight={diffuseHeight}
        hasApiKey={hasApiKey}
        isGenerating={isGeneratingPbr}
        mapStatuses={pbrStatuses}
        errorMessage={pbrError}
        onGenerate={onGeneratePbrMaps}
        onInspectChannel={onInspectPbrChannel}
        onOpenSettings={onOpenSettings}
      />

      {/* Physical Tile Scale for SketchUp */}
      <div className="rounded-xl border border-[#eaeae7] bg-[#fafaf9] p-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-[10.5px] font-medium tracking-[0.06em] text-[#8a8a84] uppercase">
              {t.spec.physicalScaleTitle}
            </p>
            <p className="mt-0.5 text-[10.5px] text-[#5c5c58]">{t.spec.physicalScaleHint}</p>
          </div>
          <div className="flex rounded-md border border-[#eaeae7] bg-white p-0.5">
            {(['in', 'cm', 'mm'] as MeasurementUnit[]).map((u) => (
              <button
                key={u}
                type="button"
                onClick={() => setUnit(u)}
                className={`rounded px-1.5 py-0.5 text-[10.5px] font-medium ${
                  unit === u ? 'bg-[#141414] text-white' : 'text-[#5c5c58] hover:text-[#141414]'
                }`}
              >
                {u}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-2.5 grid grid-cols-2 gap-2">
          <div className="flex items-center rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1">
            <span className="text-[10.5px] font-medium text-[#8a8a84]">W</span>
            <input
              type="number"
              min={1}
              step="any"
              value={widthDisplay}
              onChange={(e) => {
                const nextCm = unitToCm(Number(e.target.value), unit);
                commitMeta({
                  ...metaDraft,
                  physicalScale: { ...metaDraft.physicalScale, widthCm: nextCm },
                });
              }}
              className="w-full bg-transparent text-right text-[12px] font-medium text-[#141414] tabular-nums focus:outline-none"
            />
            <span className="ml-1 text-[10.5px] text-[#8a8a84]">{unit}</span>
          </div>
          <div className="flex items-center rounded-lg border border-[#eaeae7] bg-white px-2.5 py-1">
            <span className="text-[10.5px] font-medium text-[#8a8a84]">H</span>
            <input
              type="number"
              min={1}
              step="any"
              value={heightDisplay}
              onChange={(e) => {
                const nextCm = unitToCm(Number(e.target.value), unit);
                commitMeta({
                  ...metaDraft,
                  physicalScale: { ...metaDraft.physicalScale, heightCm: nextCm },
                });
              }}
              className="w-full bg-transparent text-right text-[12px] font-medium text-[#141414] tabular-nums focus:outline-none"
            />
            <span className="ml-1 text-[10.5px] text-[#8a8a84]">{unit}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={handleCopyScale}
          className="mt-2 inline-flex items-center gap-1.5 text-[11px] font-medium text-[#5c5c58] hover:text-[#141414]"
        >
          {copiedScale ? (
            <>
              <Check className="h-3 w-3 text-emerald-700" /> {t.spec.copiedScale(scaleReadout)}
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" /> {t.spec.copyScale(scaleReadout)}
            </>
          )}
        </button>
      </div>

      {/* V-Ray / Enscape Render Guidance */}
      <div className="rounded-xl border border-[#eaeae7] bg-[#fafaf9] p-3">
        <p className="text-[10.5px] font-medium tracking-[0.06em] text-[#8a8a84] uppercase">
          {t.spec.renderHintsTitle}
        </p>
        <div className="mt-2 grid grid-cols-3 gap-1.5 text-center">
          <div className="rounded-lg border border-[#eaeae7] bg-white p-1.5">
            <p className="text-[10px] text-[#8a8a84]">{t.spec.roughness}</p>
            <p className="mt-0.5 text-[12.5px] font-medium text-[#141414] tabular-nums">
              {metaDraft.renderHints.roughness.toFixed(2)}
            </p>
          </div>
          <div className="rounded-lg border border-[#eaeae7] bg-white p-1.5">
            <p className="text-[10px] text-[#8a8a84]">{t.spec.reflection}</p>
            <p className="mt-0.5 text-[12.5px] font-medium text-[#141414]">
              {t.enums.reflectivity[metaDraft.renderHints.reflectivity]}
            </p>
          </div>
          <div className="rounded-lg border border-[#eaeae7] bg-white p-1.5">
            <p className="text-[10px] text-[#8a8a84]">{t.spec.bump}</p>
            <p className="mt-0.5 text-[12.5px] font-medium text-[#141414]">
              {t.enums.bumpStrength[metaDraft.renderHints.bumpStrength]}
            </p>
          </div>
        </div>
        {metaDraft.renderHints.notes && (
          <p className="mt-2 text-[11px] leading-relaxed text-[#5c5c58]">
            {metaDraft.renderHints.notes}
          </p>
        )}
      </div>
    </div>
  );
}
