import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium, expect } from "@playwright/test";

// Exercise the two-step UI with synthetic account data. The fixture has no network ports.
const bundle = await build({
  bundle: true,
  write: false,
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  stdin: {
    resolveDir: process.cwd(),
    loader: "tsx",
    contents: `
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import {PropertyFollowup} from './src/components/admin/whatsapp/PropertyFollowup';
    const root=createRoot(document.getElementById('root'));
    window.selectEnquiry=(id)=>root.render(<PropertyFollowup key={id} inquiryId={id} current={()=>true}/>);
    window.selectEnquiry('Z700111');`,
  },
  plugins: [
    {
      name: "synthetic-property-api",
      setup(b) {
        b.onResolve({ filter: /^@\/lib\/neon\/property-followup$/ }, () => ({
          path: "api",
          namespace: "fixture",
        }));
        b.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
          contents: `
      window.approved=[];
      export async function reviewPropertyAlert(id){const state=window.reviewState ?? (window.approved.includes(id)?'queued':'ready');return {listing:id,recipient:'張秋',state,target:state==='ready'?{listing:id}:null,previewOnly:!!window.previewOnly};}
      export async function queuePropertyAlert({inquiryId,target}){if(inquiryId!==target.listing)throw Error('Wrong enquiry');window.approved.push(inquiryId);return true;}`,
        }));
      },
    },
  ],
});
const browser = await chromium.launch();
try {
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } });
    await page.route("**/*", (r) => r.abort());
    await page.setContent('<main id="root"></main>');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const review = page.getByRole("button", { name: "核對樓盤跟進通知" });
    await review.click();
    await expect(page.getByRole("button", { name: "批准補發 Z700111 給張秋" })).toBeVisible();
    assert.deepEqual(await page.evaluate(() => window.approved), []);
    await page.evaluate(() => window.selectEnquiry("Z700222"));
    await expect(page.getByText("批准補發 Z700111 給張秋")).toHaveCount(0);
    await review.click();
    await page.getByRole("button", { name: "批准補發 Z700222 給張秋" }).click();
    await expect(page.getByText("Z700222 · 張秋 · 已排期")).toBeVisible();
    assert.deepEqual(await page.evaluate(() => window.approved), ["Z700222"]);
    await page.evaluate(() => {
      window.previewOnly = true;
      window.selectEnquiry("Z700111");
    });
    await review.click();
    await expect(page.getByText("Z700111 · 張秋 · 可補發")).toBeVisible();
    await expect(page.getByRole("button", { name: /批准補發/ })).toHaveCount(0);
    for (const [state, label] of Object.entries({
      failed: "發送失敗",
      cancelled: "已取消",
      unsent: "未有發送",
      unknown: "送達結果未明",
    })) {
      await page.evaluate((value) => {
        window.reviewState = value;
        window.previewOnly = false;
      }, state);
      await review.click();
      await expect(page.getByText(`Z700111 · 張秋 · ${label}`)).toBeVisible();
      await expect(page.getByRole("button", { name: /批准補發/ })).toHaveCount(0);
    }
    await page.close();
    console.log(`PASS per-property approval and terminal delivery states at ${width}px`);
  }
} finally {
  await browser.close();
}
