type SettingRowProps = {
  className?: string;
  value?: string;
  label?: string;
  glyphPath?: string;
  glyphClass?: string;
  iconClass?: string;
};

export function SettingRow({ className = "", value = "Dark", label = "Appearance", glyphPath = "M8 5 a3 3 0 1 0 0 6 a3 3 0 1 0 0 -6 Z M8 1 V2.5 M8 13.5 V15 M1 8 H2.5 M13.5 8 H15 M3 3 L4.1 4.1 M11.9 11.9 L13 13 M3 13 L4.1 11.9 M11.9 4.1 L13 3", glyphClass = "fill-none stroke-[#8AA2FF] stroke-[1.5]", iconClass = "bg-[#5B7CFF33]" }: SettingRowProps) {
  return (
    <div className={`flex gap-(--row-gap) pr-[16px] pl-[12px] items-center ${className}`}>
      <div className={`w-[28px] h-[28px] shrink-0 flex justify-center items-center rounded-[8px] ${iconClass}`}>
        <svg className={`w-[16px] h-[16px] shrink-0 ${glyphClass}`} viewBox="0 0 16 16" overflow="visible" aria-hidden="true">
          <path d={glyphPath} />
        </svg>
      </div>
      <p className="flex-1 basis-0 min-w-0 text-text font-hanken-grotesk text-[15px] font-[500] leading-[1.3]">{label}</p>
      <span className="whitespace-nowrap shrink-0 text-text-muted font-hanken-grotesk text-[15px] font-[400] leading-[1.3]">{value}</span>
      <svg className="w-[16px] h-[16px] shrink-0 fill-none stroke-text-subtle stroke-[1.5]" viewBox="0 0 16 16" overflow="visible" aria-hidden="true">
        <path d="M6 3 L11 8 L6 13" />
      </svg>
    </div>
  );
}
