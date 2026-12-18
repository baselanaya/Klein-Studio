import { SettingRow } from "./components/SettingRow";
import { Toggle } from "./components/Toggle";

export function Settings() {
  return (
    <div className="w-[390px] h-[844px] flex flex-col items-start overflow-hidden bg-background">
      <div className="self-stretch h-[47px] shrink-0 flex pt-[14px] pr-[28px] pl-[32px] justify-between items-center">
        <span className="whitespace-nowrap shrink-0 text-text font-hanken-grotesk text-[16px] font-[600] leading-[1.3]">9:41</span>
        <div className="shrink-0 flex gap-[6px] items-center">
          <div className="shrink-0 flex gap-[2px] items-end">
            <div className="w-[3px] h-[4px] shrink-0 rounded-[1px] bg-text" />
            <div className="w-[3px] h-[6px] shrink-0 rounded-[1px] bg-text" />
            <div className="w-[3px] h-[8px] shrink-0 rounded-[1px] bg-text" />
            <div className="w-[3px] h-[10px] shrink-0 rounded-[1px] bg-text" />
          </div>
          <div className="w-[25px] h-[12px] shrink-0 flex p-[2px] items-start rounded-[4px] outline-solid outline-[1px] -outline-offset-[0.5px] outline-[#787D88]">
            <div className="w-[16px] self-stretch shrink-0 rounded-[2px] bg-text" />
          </div>
        </div>
      </div>
      <div className="self-stretch flex-1 basis-0 min-h-0 flex flex-col gap-[20px] pt-[8px] pr-[16px] pl-[16px] items-start">
        <header className="self-stretch shrink-0 flex px-[4px] items-start">
          <h1 className="whitespace-nowrap shrink-0 text-text font-hanken-grotesk text-[32px] font-[700] leading-[1.15]">Settings</h1>
        </header>
        <div className="self-stretch shrink-0 flex gap-(--row-gap) p-[16px] items-center rounded-(--radius-card) bg-surface outline-solid outline-[1px] -outline-offset-[0.5px] outline-border shadow-[0px_1px_2px_#0000004D]">
          <div className="w-[48px] h-[48px] shrink-0 flex justify-center items-center rounded-[24px] bg-accent">
            <span className="whitespace-nowrap shrink-0 text-[#FFFFFF] font-hanken-grotesk text-[17px] font-[600] leading-[1.3]">S</span>
          </div>
          <div className="flex-1 basis-0 min-w-0 flex flex-col gap-[2px] items-start">
            <span className="whitespace-nowrap shrink-0 text-text font-hanken-grotesk text-[17px] font-[600] leading-[1.3]">Studio account</span>
            <span className="whitespace-nowrap shrink-0 text-text-muted font-hanken-grotesk text-[13px] font-[400] leading-[1.3]">studio@example.com</span>
          </div>
          <div className="h-[22px] shrink-0 flex px-[8px] items-center rounded-[11px] bg-[#5B7CFF33]">
            <span className="whitespace-nowrap shrink-0 text-[#8AA2FF] font-hanken-grotesk text-[12px] font-[600] leading-[1.3]">Pro</span>
          </div>
          <svg className="w-[16px] h-[16px] shrink-0 fill-none stroke-text-subtle stroke-[1.5]" viewBox="0 0 16 16" overflow="visible" aria-hidden="true">
            <path d="M6 3 L11 8 L6 13" />
          </svg>
        </div>
        <div className="self-stretch shrink-0 flex flex-col gap-[8px] items-start">
          <div className="self-stretch shrink-0 flex px-[4px] items-start">
            <h2 className="whitespace-nowrap shrink-0 text-text-subtle font-hanken-grotesk text-[13px] font-[600] leading-[1.3]">Preferences</h2>
          </div>
          <section className="self-stretch shrink-0 flex flex-col items-start overflow-hidden rounded-(--radius-card) bg-surface outline-solid outline-[1px] -outline-offset-[0.5px] outline-border shadow-[0px_1px_2px_#0000004D]">
            <SettingRow className="self-stretch h-[52px] shrink-0" />
            <div className="self-stretch h-[1px] shrink-0 flex pl-[52px] items-start">
              <div className="flex-1 basis-0 min-w-0 h-[1px] bg-border" />
            </div>
            <div className="self-stretch h-[52px] shrink-0 flex gap-(--row-gap) pr-[16px] pl-[12px] items-center">
              <div className="w-[28px] h-[28px] shrink-0 flex justify-center items-center rounded-[8px] bg-[#5B7CFF33]">
                <svg className="w-[16px] h-[16px] shrink-0 fill-none stroke-[#8AA2FF] stroke-[1.5]" viewBox="0 0 16 16" overflow="visible" aria-hidden="true">
                  <path d="M4 11.5 V7.5 a4 4 0 0 1 8 0 V11.5 L13 12.5 H3 Z M6.5 14.5 H9.5" />
                </svg>
              </div>
              <p className="flex-1 basis-0 min-w-0 text-text font-hanken-grotesk text-[15px] font-[500] leading-[1.3]">Notifications</p>
              <Toggle className="w-[44px] h-[26px] shrink-0" />
            </div>
            <div className="self-stretch h-[1px] shrink-0 flex pl-[52px] items-start">
              <div className="flex-1 basis-0 min-w-0 h-[1px] bg-border" />
            </div>
            <SettingRow className="self-stretch h-[52px] shrink-0" value="English" label="Language" glyphPath="M8 2 a6 6 0 1 0 0 12 a6 6 0 1 0 0 -12 Z M2 8 H14 M8 2 C5.5 4 5.5 12 8 14 M8 2 C10.5 4 10.5 12 8 14" />
          </section>
        </div>
        <div className="self-stretch shrink-0 flex flex-col gap-[8px] items-start">
          <div className="self-stretch shrink-0 flex px-[4px] items-start">
            <h2 className="whitespace-nowrap shrink-0 text-text-subtle font-hanken-grotesk text-[13px] font-[600] leading-[1.3]">Agents</h2>
          </div>
          <section className="self-stretch shrink-0 flex flex-col items-start overflow-hidden rounded-(--radius-card) bg-surface outline-solid outline-[1px] -outline-offset-[0.5px] outline-border shadow-[0px_1px_2px_#0000004D]">
            <div className="self-stretch h-[52px] shrink-0 flex gap-(--row-gap) pr-[16px] pl-[12px] items-center">
              <div className="w-[28px] h-[28px] shrink-0 flex justify-center items-center rounded-[8px] bg-[#E0447C2E]">
                <svg className="w-[16px] h-[16px] shrink-0 fill-none stroke-[#F58FB2] stroke-[1.5]" viewBox="0 0 16 16" overflow="visible" aria-hidden="true">
                  <path d="M8 1.5 L9.6 6.4 L14.5 8 L9.6 9.6 L8 14.5 L6.4 9.6 L1.5 8 L6.4 6.4 Z" />
                </svg>
              </div>
              <p className="flex-1 basis-0 min-w-0 text-text font-hanken-grotesk text-[15px] font-[500] leading-[1.3]">Let agents edit</p>
              <Toggle className="w-[44px] h-[26px] shrink-0" toggleClass="p-[2px] justify-end rounded-[13px] bg-[#E0447C]" />
            </div>
            <div className="self-stretch h-[1px] shrink-0 flex pl-[52px] items-start">
              <div className="flex-1 basis-0 min-w-0 h-[1px] bg-border" />
            </div>
            <div className="self-stretch h-[52px] shrink-0 flex gap-(--row-gap) pr-[16px] pl-[12px] items-center">
              <div className="w-[28px] h-[28px] shrink-0 flex justify-center items-center rounded-[8px] bg-[#E0447C2E]">
                <svg className="w-[16px] h-[16px] shrink-0 fill-none stroke-[#F58FB2] stroke-[1.5]" viewBox="0 0 16 16" overflow="visible" aria-hidden="true">
                  <path d="M8 1.5 L13 3.5 V8 C13 11 10.8 13.3 8 14.5 C5.2 13.3 3 11 3 8 V3.5 Z" />
                </svg>
              </div>
              <p className="flex-1 basis-0 min-w-0 text-text font-hanken-grotesk text-[15px] font-[500] leading-[1.3]">Ask before deleting</p>
              <Toggle className="w-[44px] h-[26px] shrink-0" toggleClass="p-[2px] rounded-[13px] bg-[#787D88]" />
            </div>
          </section>
          <div className="self-stretch shrink-0 flex px-[4px] items-start">
            <p className="flex-1 basis-0 min-w-0 text-text-subtle font-hanken-grotesk text-[12px] font-[400] leading-[1.35]">Agents connect over MCP. Every edit is a transaction you can review and undo.</p>
          </div>
        </div>
        <div className="self-stretch shrink-0 flex flex-col gap-[8px] items-start">
          <div className="self-stretch shrink-0 flex px-[4px] items-start">
            <h2 className="whitespace-nowrap shrink-0 text-text-subtle font-hanken-grotesk text-[13px] font-[600] leading-[1.3]">Account</h2>
          </div>
          <section className="self-stretch shrink-0 flex flex-col items-start overflow-hidden rounded-(--radius-card) bg-surface outline-solid outline-[1px] -outline-offset-[0.5px] outline-border shadow-[0px_1px_2px_#0000004D]">
            <SettingRow className="self-stretch h-[52px] shrink-0" value="2.4 of 5 GB" label="Storage" glyphPath="M3 4.5 a5 2 0 0 0 10 0 a5 2 0 0 0 -10 0 V11.5 a5 2 0 0 0 10 0 V4.5 M3 8 a5 2 0 0 0 10 0" glyphClass="fill-none stroke-text-muted stroke-[1.5]" iconClass="bg-[#18191D]" />
            <div className="self-stretch h-[1px] shrink-0 flex pl-[52px] items-start">
              <div className="flex-1 basis-0 min-w-0 h-[1px] bg-border" />
            </div>
            <div className="self-stretch h-[52px] shrink-0 flex gap-(--row-gap) pr-[16px] pl-[12px] items-center">
              <div className="w-[28px] h-[28px] shrink-0 flex justify-center items-center rounded-[8px] bg-[#F0604C29]">
                <svg className="w-[16px] h-[16px] shrink-0 fill-none stroke-[#FF8A75] stroke-[1.5]" viewBox="0 0 16 16" overflow="visible" aria-hidden="true">
                  <path d="M6.5 2.5 H3 V13.5 H6.5 M6.5 8 H14 M11 5 L14 8 L11 11" />
                </svg>
              </div>
              <p className="flex-1 basis-0 min-w-0 text-[#FF8A75] font-hanken-grotesk text-[15px] font-[500] leading-[1.3]">Sign out</p>
            </div>
          </section>
        </div>
      </div>
      <footer className="self-stretch shrink-0 flex flex-col gap-(--row-gap) pb-[8px] items-center">
        <span className="whitespace-nowrap shrink-0 text-text-subtle font-commit-mono text-[11px] font-[400] leading-[1.3]">Klein Studio 0.1.0</span>
        <div className="w-[134px] h-[5px] shrink-0 rounded-[3px] bg-text" />
      </footer>
    </div>
  );
}
