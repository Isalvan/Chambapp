/** Styles of the guided overlays (field picker, imputation recorder), in their shadow roots. */
export const OVERLAY_CSS = `
:host { all: initial; }
* { box-sizing: border-box; font-family: 'Geist', system-ui, -apple-system, 'Segoe UI', sans-serif; }
.box { position: fixed; pointer-events: none; z-index: 2147483646; border: 2px solid #ff2e56;
  background: rgba(255, 46, 86, .12); border-radius: 4px; transition: all .08s ease-out; display: none; }
.box.locked { border-color: #88cbb2; background: rgba(136, 203, 178, .16); }
.tag { position: absolute; left: -2px; top: -24px; background: #ff2e56; color: #fff; font-size: 12px;
  font-weight: 600; padding: 3px 8px; border-radius: 4px 4px 4px 0; white-space: nowrap; }
.box.locked .tag { background: #2f7d62; }
.panel { position: fixed; left: 50%; transform: translateX(-50%); bottom: 20px; z-index: 2147483647;
  width: min(440px, calc(100vw - 24px)); background: #1b1b1e; color: #e4e1e6; border: 1px solid #353038;
  border-radius: 12px; box-shadow: 0 18px 50px rgba(0,0,0,.45); padding: 16px 18px; font-size: 14px; line-height: 1.45; }
.panel.top { bottom: auto; top: 20px; }
.head { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
.logo { width: 22px; height: 22px; border-radius: 6px; background: #cc003c; color: #fff; display: grid;
  place-items: center; font-weight: 700; font-size: 13px; }
.brand { font-weight: 600; }
.step { margin-left: auto; color: #a9a4ad; font-size: 12px; }
.move { background: none; border: 0; color: #a9a4ad; cursor: pointer; font-size: 16px; padding: 0 2px; }
.bar { height: 4px; background: #252529; border-radius: 4px; overflow: hidden; margin-bottom: 12px; }
.bar > span { display: block; height: 100%; background: #ff2e56; transition: width .2s; }
h2 { font-size: 17px; margin: 0 0 4px; font-weight: 600; color: #fff; }
h2 em { font-style: normal; color: #ffb3b6; }
p { margin: 0 0 10px; color: #c9c5cc; }
.quote { background: #0e0e11; border: 1px solid #353038; border-radius: 8px; padding: 8px 10px; margin: 0 0 12px;
  max-height: 120px; overflow: auto; white-space: pre-wrap; color: #fff; word-break: break-word; }
.warn { color: #ffcf8a; }
.ok { color: #88cbb2; }
.row { display: flex; flex-wrap: wrap; gap: 8px; }
button.b { border: 1px solid #353038; background: #252529; color: #e4e1e6; border-radius: 8px; padding: 8px 12px;
  font-size: 13px; font-weight: 500; cursor: pointer; }
button.b:hover { border-color: #6b6470; }
button.b:focus-visible { outline: 2px solid #ffb3b6; outline-offset: 2px; }
button.primary { background: #cc003c; border-color: #cc003c; color: #fff; }
button.primary:hover { background: #e0084a; }
button.ghost { background: none; border-color: transparent; color: #a9a4ad; }
ul { list-style: none; padding: 0; margin: 0 0 12px; display: grid; gap: 6px; }
li { display: flex; gap: 8px; align-items: baseline; }
li b { min-width: 130px; font-weight: 500; color: #a9a4ad; }
li span { color: #fff; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
label { display: block; font-size: 12px; color: #a9a4ad; margin-bottom: 4px; }
input, textarea { width: 100%; background: #0e0e11; color: #fff; border: 1px solid #353038; border-radius: 8px; padding: 8px 10px;
  font-size: 14px; margin-bottom: 12px; }
input:focus, textarea:focus { outline: 2px solid #ff2e56; border-color: transparent; }
.pulse { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: #ff2e56; margin-right: 6px;
  animation: pulse 1.2s infinite; }
@keyframes pulse { 0%,100% { opacity: 1 } 50% { opacity: .25 } }
.steps { list-style: decimal; padding-left: 20px; display: block; max-height: 150px; overflow: auto; }
.steps li { display: list-item; color: #fff; margin-bottom: 4px; }
.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 10px; }
.grid button.b { text-align: left; }
`;
