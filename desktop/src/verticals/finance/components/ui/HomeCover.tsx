import { BRAND_MARK, PRODUCT_NAME, PRODUCT_TAGLINE } from "@/lib/brand";

/**
 * 首页封面：通栏大图（scripts/brand/build_cover_images.py 从 assets/brand/cover.jpg 裁出的
 * public/cover-wide.jpg），左下角压产品字标与定位语，右上角压日期。
 *
 * 🔴 用裁好的横图，不要拿原图的 object-fit: cover 硬塞 —— 原图是竖的，横过来只会露出中间一条，
 *    人的头和手都会被切掉。裁切框见脚本，换图重跑脚本即可。
 * - 图上文字一律白字 + 渐变压暗，不依赖主题色：图本身是深色红调，浅色主题下也要读得清。
 * - 文字统一压在左下角「车窗玻璃」那片干净的红色上，右边留给脸，谁也不挡谁。
 * - 不加按钮、不加跳转：首页往下就是指数条和自选/持仓。
 */
const IMAGE = "/cover-wide.jpg";

const today = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "long",
  day: "numeric",
  weekday: "long",
}).format(new Date());

export function HomeCover() {
  return (
    <section aria-label={`${PRODUCT_NAME} 封面`} className="mb-3">
      <div className="glass relative overflow-hidden rounded-xl border-primary/25">
        <img
          src={IMAGE}
          alt=""
          aria-hidden="true"
          className="block h-[200px] w-full object-cover object-[62%_50%] sm:h-[260px] lg:h-[320px]"
        />
        {/* 左压暗保证字读得清，底部再压一层接住面板下沿；右侧脸那一块不动 */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "linear-gradient(90deg, rgba(0,0,0,.72) 0%, rgba(0,0,0,.34) 34%, rgba(0,0,0,0) 58%)," +
              "linear-gradient(180deg, rgba(0,0,0,.22) 0%, rgba(0,0,0,0) 30%, rgba(0,0,0,.55) 100%)",
          }}
        />
        <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-4 sm:p-5">
          <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-white/60">{today}</p>
          <div className="max-w-[58%]">
            <h2 className="workspace-brand text-[26px] font-semibold leading-tight tracking-tight text-white sm:text-[34px]">
              {BRAND_MARK[0]}
              <span className="text-[#FF6B2C]">{BRAND_MARK[1]}</span>
            </h2>
            <p className="mt-1 hidden text-[12.5px] leading-5 text-white/70 sm:block">{PRODUCT_TAGLINE}</p>
          </div>
        </div>
      </div>
    </section>
  );
}
