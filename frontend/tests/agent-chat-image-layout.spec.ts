import { panBelowTopbar } from "./canvas-blank-fixture";
import {createCanvas,loadImage} from "../../backend/node_modules/@napi-rs/canvas/index.js";
import { test, expect } from "./writing-board-fixture";
import {
  renderImageContext,
  imageLayout,
} from "../../backend/src/agent-chat/image-context";

test("提问采用画布三行连线标签的实际边框，整块遮住图例并隐藏标签原文", async ({
  page,
  workspace,
}) => {
  await page.route(
    (url) => url.pathname === "/api/agent-chat/status",
    (route) =>
      route.fulfill({ json: { loggedIn: true, modelAvailable: true } }),
  );
  const projectId = (await workspace.state()).project.id;
  const command = (type: string, expected: unknown, payload: unknown) =>
    workspace.execute(page, {
      type,
      expected,
      payload,
      commandId: crypto.randomUUID(),
      projectId,
    });
  const base64 = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = c.height = 8;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "red";
    ctx.fillRect(0, 0, 8, 8);
    return c.toDataURL().split(",")[1]!;
  });
  await command("asset.save", null, {
    id: "red",
    name: "合成红图.png",
    mime: "image/png",
    base64,
  });
  await command("image.create", null, {
    id: "chart",
    content: { assetId: "red", crop: { x: 0, y: 0, width: 1, height: 1 } },
    pose: { x: 10, y: 20, width: 450, height: 300, rotation: 0 },
  });
  await command("shape.create", null, {
    id: "narrow",
    content: { shapeType: "ellipse", shortText: "W".repeat(20) },
    pose: { x: 200, y: 40, width: 40, height: 45 },
  });
  await command("text.create", null, {
    id: "tabbed",
    content: {
      runs: [{ text: "\t\tX" }],
      fontSize: 18,
      lineHeight: 1.5,
      align: "left",
      widthMode: "fixed",
      width: 230,
    },
    pose: { x: 70, y: 235, width: 230, height: 27 },
  });
  await command("connector.create", null, {
    id: "line",
    start: { kind: "free", point: { x: 110, y: 165 } },
    end: { kind: "free", point: { x: 310, y: 165 } },
  });
  const labelText = "WWWWWWWWWWW WWWWWWWWWWW WWWWWWWWWWW";
  await command(
    "connector.label",
    (await workspace.state()).connectors![0]!.versionId,
    {
      id: "line",
      label: {
        text: labelText,
        position: 0.5,
        fontSize: 16,
        color: "#000000",
        bold: false,
      },
    },
  );
  await page.reload();
  const pose = (await workspace.state()).images![0]!.item.pose;
  await panBelowTopbar(page);
  expect((await workspace.state()).images![0]!.item.pose).toEqual(pose);
  const image = page.getByRole("img", { name: "合成红图.png" });
  await image.click({ position: { x: 10, y: 10 } });
  await page.getByRole("button", { name: "固定到本对话", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Codex 对话" });
  await expect(panel.getByRole("region", { name: "本对话固定" })).toBeVisible();
  await panel.getByRole("textbox", { name: "消息" }).fill("合成问题");
  const sent = page.waitForRequest(
    (req) =>
      new URL(req.url()).pathname.endsWith("/turns") && req.method() === "POST",
  );
  await panel.getByRole("button", { name: "发送", exact: true }).click();
  const post = (await sent).postDataJSON();
  expect(JSON.stringify(post)).not.toContain(labelText);
  const layout = imageLayout.parse(post.imageLayout),
    box = layout.bounds.find((b) => b.kind === "label" && b.id === "line")!;
  expect(box.height).toBeGreaterThan(65);
  const state = await workspace.state(),
    selected = state.images![0]!;
  const shapeBox = layout.bounds.find(
    (b) => b.id === state.shapes![0]!.item.id,
  )!;
  expect(shapeBox.x).toBeCloseTo(200);
  expect(shapeBox.width).toBeCloseTo(40);
  const tabBox = layout.bounds.find((b) => b.id === state.texts![0]!.item.id)!;
  const glyph = await page
    .locator(".canvas-text-content span")
    .evaluate((el) => {
      const range = document.createRange(),
        text = el.firstChild!;
      range.setStart(text, 2);
      range.setEnd(text, 3);
      const glyph = range.getBoundingClientRect(),
        viewport = el.closest(".react-flow__viewport")!,
        origin = viewport.getBoundingClientRect();
      const scale = new DOMMatrixReadOnly(getComputedStyle(viewport).transform)
        .a;
      return {
        x: (glyph.left + glyph.width / 2 - origin.left) / scale,
        y: (glyph.top + glyph.height / 2 - origin.top) / scale,
      };
    });
  expect(tabBox.x + tabBox.width).toBeGreaterThan(glyph.x);
  expect(glyph.x).toBeGreaterThan(tabBox.x + 30);
  expect(JSON.stringify(post.imageLayout)).not.toContain("X");
  const rendered = (await renderImageContext(
    state,
    new Set([selected.item.id]),
    () => ({
      id: "red",
      name: "red",
      hash: "",
      mime: "image/png",
      base64,
      width: 8,
      height: 8,
    }),
    new Set(),
    layout,
  ))!;
  const pixels = await page.evaluate(
    async ({ url, box, pose, glyph }) => {
      const img = new Image();
      img.src = url;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const at = (y: number) =>
        Array.from(
          ctx.getImageData(
            Math.floor(box.x + box.width / 2 - pose.x),
            Math.floor(y - pose.y),
            1,
            1,
          ).data,
        );
      return [
        at(box.y - 2),
        at(box.y + 2),
        at(box.y + box.height - 2),
        at(box.y + box.height + 2),
        Array.from(
          ctx.getImageData(
            Math.floor(glyph.x - pose.x),
            Math.floor(glyph.y - pose.y),
            1,
            1,
          ).data,
        ),
      ];
    },
    { url: rendered.url, box, pose: selected.item.pose, glyph },
  );
  expect(pixels).toEqual([
    [255, 0, 0, 255],
    [163, 163, 163, 255],
    [163, 163, 163, 255],
    [255, 0, 0, 255],
    [163, 163, 163, 255],
  ]);
});

test("放大的两条黑白线按画布浏览器插值，传入图保留过渡灰度", async ({
  page,
  workspace,
}) => {
  const projectId = (await workspace.state()).project.id;
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 2;
    canvas.height = 1;
    const c = canvas.getContext("2d")!;
    c.fillStyle = "black";
    c.fillRect(0, 0, 1, 1);
    c.fillStyle = "white";
    c.fillRect(1, 0, 1, 1);
    return canvas.toDataURL().split(",")[1]!;
  });
  const execute = (type: string, payload: unknown) =>
    workspace.execute(page, {
      projectId,
      commandId: crypto.randomUUID(),
      type,
      expected: null,
      payload,
    });
  await execute("asset.save", {
    id: "lines",
    name: "合成细线.png",
    mime: "image/png",
    base64,
  });
  await execute("image.create", {
    id: "chart",
    content: { assetId: "lines", crop: { x: 0, y: 0, width: 1, height: 1 } },
    pose: { x: 10, y: 20, width: 96, height: 32, rotation: 0 },
  });
  await page.reload();
  const pose = (await workspace.state()).images![0]!.item.pose;
  await panBelowTopbar(page);
  expect((await workspace.state()).images![0]!.item.pose).toEqual(pose);
  const node = page.getByRole("img", { name: "合成细线.png" });
  await expect(node.locator("img")).toBeVisible();
  await node.locator("img").evaluate((el: HTMLImageElement) => el.decode());
  const screenshot = await node.screenshot({ scale: "css" }),
    state = await workspace.state();
  const output = (await renderImageContext(
    state,
    new Set([state.images![0]!.item.id]),
    () => ({
      id: "lines",
      name: "lines",
      hash: "",
      mime: "image/png",
      base64,
      width: 2,
      height: 1,
    }),
  ))!;
  const values = await page.evaluate(
    async (urls) => {
      return Promise.all(
        urls.map(async (url) => {
          const img = new Image();
          img.src = url;
          await img.decode();
          const c = document.createElement("canvas");
          c.width = img.width;
          c.height = img.height;
          const ctx = c.getContext("2d")!;
          ctx.drawImage(img, 0, 0);
          return [0.15, 0.35, 0.5, 0.65, 0.85].map(
            (f) =>
              ctx.getImageData(
                Math.floor(img.width * f),
                Math.floor(img.height / 2),
                1,
                1,
              ).data[0]!,
          );
        }),
      );
    },
    ["data:image/png;base64," + screenshot.toString("base64"), output.url],
  );
  expect(values[0]![2]).toBeGreaterThan(90);
  expect(values[0]![2]).toBeLessThan(165);
  for (const [i, v] of values[0]!.entries())
    expect(Math.abs(values[1]![i]! - v)).toBeLessThanOrEqual(12);
});

test("固定图片时有尚未确认的便签移动就保留问题，保存确认后允许发送", async ({
  page,
  workspace,
}) => {
  await page.route(
    (url) => url.pathname === "/api/agent-chat/status",
    (route) =>
      route.fulfill({ json: { loggedIn: true, modelAvailable: true } }),
  );
  const projectId = (await workspace.state()).project.id;
  const execute = (type: string, payload: unknown) =>
    workspace.execute(page, {
      projectId,
      commandId: crypto.randomUUID(),
      type,
      expected: null,
      payload,
    });
  const base64 = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = c.height = 4;
    return c.toDataURL().split(",")[1]!;
  });
  await execute("asset.save", {
    id: "sample",
    name: "合成样图.png",
    mime: "image/png",
    base64,
  });
  await execute("image.create", {
    id: "chart",
    content: { assetId: "sample", crop: { x: 0, y: 0, width: 1, height: 1 } },
    pose: { x: 130, y: 180, width: 120, height: 100, rotation: 0 },
  });
  await execute("shape.create", {
    id: "note",
    content: { shapeType: "rectangle", shortText: "便签", fill: "#ffaa00" },
    pose: { x: 320, y: 180, width: 80, height: 60 },
  });
  await page.reload();
  const image = page.getByRole("img", { name: "合成样图.png" });
  await image.click();
  await page.getByRole("button", { name: "固定到本对话", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Codex 对话" });
  await expect(panel.getByRole("region", { name: "本对话固定" })).toBeVisible();
  const question = panel.getByRole("textbox", { name: "消息" }),
    send = panel.getByRole("button", { name: "发送", exact: true });
  await question.fill("图例是什么");
  const held = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  await page.route("**/api/mapping/execute", async (route) => {
    if (route.request().postDataJSON()?.type === "shape.move") {
      held.resolve();
      await release.promise;
    }
    await route.continue();
  });
  let sent = 0;
  page.on("request", (req) => {
    if (new URL(req.url()).pathname.endsWith("/turns")) sent++;
  });
  const note = page.getByRole("img", { name: "便签", exact: true });
  await note.click();
  const a = (await note.boundingBox())!,
    b = (await image.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
  await page.mouse.up();
  try {
    await held.promise;
    await send.click();
    await expect(
      panel.getByText("画布有尚未保存的更改，请在保存或取消后发送图片。"),
    ).toBeVisible();
    expect(sent).toBe(0);
    await expect(question).toHaveText("图例是什么");
  } finally {
    release.resolve();
  }
  await expect
    .poll(async () => (await workspace.state()).shapes![0]!.item.pose.x)
    .toBeLessThan(250);
  await expect(page.getByRole("status").filter({hasText:/^已保存到本机$/})).toBeVisible();
  await send.click();
  await expect.poll(() => sent).toBe(1);
});

test('36px 粗体批注附着到图片后的实际字高与画布一致', async ({page,workspace}) => {
  const projectId = (await workspace.state()).project.id;
  const execute = (type:string,payload:unknown,expected:unknown=null) =>
    workspace.execute(page,{commandId:crypto.randomUUID(),projectId,type,expected,payload});
  await page.route(url=>url.pathname === '/api/agent-chat/status',route=>route.fulfill({json:{loggedIn:true,modelAvailable:true}}));
  const base64 = await page.evaluate(()=>{
    const canvas=document.createElement('canvas'); canvas.width=canvas.height=2;
    const ctx=canvas.getContext('2d')!;ctx.fillStyle='white';ctx.fillRect(0,0,2,2);
    return canvas.toDataURL().split(',')[1]!;
  });
  await execute('asset.save',{id:'asset',name:'字高校准.png',mime:'image/png',base64});
  await execute('image.create',{id:'chart',content:{assetId:'asset',crop:{x:0,y:0,width:1,height:1}},
    pose:{x:30,y:30,width:260,height:180,rotation:0}});
  await execute('text.create',{id:'glyph',content:{runs:[{text:'H',bold:true,color:'#f00000'}],fontSize:36,lineHeight:1.5,align:'left',widthMode:'fixed',width:95},
    pose:{x:80,y:65,width:95,height:54}});
  await page.reload();
  const pose = (await workspace.state()).images![0]!.item.pose;
  await panBelowTopbar(page);
  expect((await workspace.state()).images![0]!.item.pose).toEqual(pose);
  const text=page.locator('.canvas-text-content');
  await text.click();
  await page.getByRole('button',{name:'附着到卡片或图片',exact:true}).click();
  await page.getByRole('img',{name:'字高校准.png'}).click({position:{x:6,y:6}});
  await expect.poll(async()=>(await workspace.state()).attachments?.length).toBe(1);
  await text.click();
  await page.getByRole('button',{name:'固定到本对话',exact:true}).click();
  const panel=page.getByRole('complementary',{name:'Codex 对话'});
  const pins = panel.getByRole('region',{name:'本对话固定'});
  await pins.getByText('已固定 1 项',{exact:true}).click();
  await expect(pins).toContainText('图片批注');
  await pins.getByRole('button',{name:'取消固定图片批注'}).click();
  await expect(pins).toHaveCount(0);
  const restore = page.waitForResponse(response => response.request().method() === 'POST' &&
    new URL(response.url()).pathname.endsWith('/context') && !!response.request().postDataJSON().pinImages);
  await panel.getByRole('button',{name:'撤销取消固定图片批注'}).click();
  const response = await restore;
  expect(response.status()).toBe(200);
  const state = await workspace.state();
  const annotationId = state.texts![0]!.item.id;
  expect(response.request().postDataJSON()).toEqual({pinImages:[annotationId]});
  expect((await response.json()).pinnedObjects).toMatchObject([{kind:'image',id:annotationId}]);
  await panel.getByRole('textbox',{name:'消息'}).fill('合成字高');
  const sent=page.waitForRequest(req=>new URL(req.url()).pathname.endsWith('/turns') && req.method()==='POST');
  await panel.getByRole('button',{name:'发送',exact:true}).click();
  const layout=imageLayout.parse((await sent).postDataJSON().imageLayout);
  expect(layout.lines?.[0]?.fontSize).toBe(36);
  const rendered=(await renderImageContext(state,new Set([state.texts![0]!.item.id]),()=>({id:'asset',name:'字高校准.png',hash:'',mime:'image/png',width:2,height:2,base64}),new Set(),layout))!;
  const shot=await text.screenshot();
  async function redHeight(bytes:Buffer) {
    const image=await loadImage(bytes), ctx=createCanvas(image.width,image.height).getContext('2d');
    ctx.drawImage(image,0,0);const pixels=ctx.getImageData(0,0,image.width,image.height).data;
    let top=image.height,bottom=-1;
    for(let y=0;y<image.height;y++) for(let x=0;x<image.width;x++){
      const i=(y*image.width+x)*4;
      if(pixels[i]!>150 && pixels[i+1]!<70 && pixels[i+2]!<70) {top=Math.min(top,y);bottom=Math.max(bottom,y);}
    }
    return bottom-top+1;
  }
  const zoom=await text.evaluate(el=>new DOMMatrixReadOnly(getComputedStyle(el.closest('.react-flow__viewport')!).transform).a);
  const expected=await redHeight(shot)/zoom, actual=await redHeight(Buffer.from(rendered.url.split(',')[1]!,'base64'));
  expect(expected).toBeGreaterThan(22);
  expect(Math.abs(expected-actual)).toBeLessThanOrEqual(3);
});

test('定位完全被同源大图遮住的图片，在最上层短暂显示目标边界', async ({page,workspace})=>{
  const projectId=(await workspace.state()).project.id;
  const execute=(type:string,payload:unknown)=>workspace.execute(page,{commandId:crypto.randomUUID(),projectId,type,expected:null,payload});
  const base64=await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=c.height=8;const ctx=c.getContext('2d')!;
    ctx.fillStyle='#223344';ctx.fillRect(0,0,8,8);return c.toDataURL().split(',')[1]!;
  });
  await execute('asset.save',{id:'same',name:'相同底图.png',mime:'image/png',base64});
  const content={assetId:'same',crop:{x:0,y:0,width:1,height:1}};
  await execute('image.create',{id:'target',content,pose:{x:260,y:120,width:80,height:80,rotation:0}});
  await execute('image.create',{id:'cover',content,pose:{x:225,y:85,width:150,height:150,rotation:0}});
  const images=(await workspace.state()).images!,target=images.find(row=>row.id==='target')!;
  const chat={id:crypto.randomUUID(),threadId:crypto.randomUUID(),projectId,model:'gpt-6-luna'};
  await page.route('**/api/agent-chat/**',route=>{
    const url = new URL(route.request().url()), path = url.pathname;
    if(path.endsWith('/status')) return route.fulfill({json:{loggedIn:true,modelAvailable:true}});
    if(path.endsWith('/conversations')) return route.fulfill({json:{conversations:url.searchParams.get('projectId') === projectId ? [chat] : [],workspaceDirectory:'/synthetic'}});
    expect(url.searchParams.get('projectId')).toBe(projectId);
    return route.fulfill({json:{...chat,busy:false,pendingCards:[],messages:[{role:'assistant',id:'answer',text:'合成答复',sources:[],
      imageSources:[{projectId,itemId:target.item.id,version:target.versionId,title:'图片 A'}]}]}});
  });
  await page.reload();
  await expect(page.getByRole('img', { name: '相同底图.png' })).toHaveCount(2);
  await page.getByRole('button',{name:'Codex 对话',exact:true}).click();
  await page.getByRole('button',{name:'定位图片 A',exact:true}).click();
  const highlight=page.locator('.image-reference-highlight');
  await expect(highlight).toHaveAttribute('data-image-item',target.item.id);
  const targetNode=page.locator(`.react-flow__node[data-id="${target.item.id}"]`);
  // Wait for viewport movement to settle before sampling a screenshot coordinate.
  await expect.poll(async()=>{
    const b=await targetNode.boundingBox(), view=await page.locator('.canvas .react-flow').boundingBox();
    return b && view ? Math.abs(b.x+b.width/2-view.x-view.width/2) : Infinity;
  }).toBeLessThan(2);
  const b=(await highlight.boundingBox())!;
  const pixel=await page.screenshot({clip:{x:Math.floor(b.x-2),y:Math.floor(b.y+b.height/2),width:1,height:1}});
  const ctx=createCanvas(1,1).getContext('2d');ctx.drawImage(await loadImage(pixel),0,0);
  expect(Array.from(ctx.getImageData(0,0,1,1).data)).toEqual([255,176,0,255]);
  await expect(highlight).toHaveCount(0);
  await page.getByRole('button',{name:'定位图片 A',exact:true}).click();
  await expect(highlight).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(highlight).toHaveCSS('animation-name', 'none');
  await expect(highlight).toHaveCount(0, { timeout: 3000 });
  expect((await workspace.state()).images!.map(row=>row.item)).toEqual(images.map(row=>row.item));
});
