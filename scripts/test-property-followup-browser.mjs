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
    window.selectEnquiry('C010698');`,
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
      export async function reviewPropertyAlert(id){const sent=window.approved.includes(id);return {listing:id,recipient:'張秋',state:sent?'queued':'ready',target:sent?null:{listing:id},previewOnly:!!window.previewOnly};}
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
    await expect(page.getByRole("button", { name: "批准補發 C010698 給張秋" })).toBeVisible();
    assert.deepEqual(await page.evaluate(() => window.approved), []);
    await page.evaluate(() => window.selectEnquiry("B069572"));
    await expect(page.getByText("批准補發 C010698 給張秋")).toHaveCount(0);
    await review.click();
    await page.getByRole("button", { name: "批准補發 B069572 給張秋" }).click();
    await expect(page.getByText("B069572 · 張秋 · 已排期")).toBeVisible();
    assert.deepEqual(await page.evaluate(() => window.approved), ["B069572"]);
    await page.evaluate(() => {
      window.previewOnly = true;
      window.selectEnquiry("C010698");
    });
    await review.click();
    await expect(page.getByText("C010698 · 張秋 · 可補發")).toBeVisible();
    await expect(page.getByRole("button", { name: /批准補發/ })).toHaveCount(0);
    await page.close();
    console.log(`PASS per-property approval at ${width}px`);
  }
} finally {
  await browser.close();
}
