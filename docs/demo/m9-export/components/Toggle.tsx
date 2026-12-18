type ToggleProps = {
  className?: string;
  toggleClass?: string;
};

export function Toggle({ className = "", toggleClass = "p-[2px] justify-end rounded-[13px] bg-accent" }: ToggleProps) {
  return (
    <div className={`flex items-start ${toggleClass} ${className}`}>
      <div className="w-[22px] h-[22px] shrink-0 rounded-full bg-[#FFFFFF] shadow-[0px_1px_2px_#0000004D]" />
    </div>
  );
}
