import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import artToys from "../../../../demo-data/art-toys.json";
import demoSeries from "../../../../demo-data/blind-box-pool.json";
import { formatLamports } from "../../shared/format/formatLamports";
import poster from "./assets/cloud-post-poster.jpg";
import "./styles/blind-box.css";

/** 页面内演练阶段，刷新或离开即结束。 / In-page preview stages, ending on refresh or navigation. */
type PreviewStage = "series" | "review" | "sealed" | "revealed";

/** 从项目的演示清单选择同一奖池的样品。 / Selects samples from the pool in the project's demo fixtures. */
const prizes = artToys.filter((item) => demoSeries.prizeFixtureIds.includes(item.fixtureId));
/** 公开样例金额，按 lamports 整数转换。 / Public sample price formatted from integer lamports. */
const price = formatLamports(String(demoSeries.priceLamports));
/** 体验流程中各步骤的名称和状态。 / Labels and stages for the guided preview. */
const steps = [
  { stage: "review", label: "核对订单" },
  { stage: "sealed", label: "开箱" },
  { stage: "revealed", label: "查看奖品" },
] as const;

/**
 * 展示盲盒系列和本地购买、开箱预览。 / Displays the collection and a local purchase and reveal preview.
 * @returns 使用演示样品、不提交钱包交易的盲盒页面。 / Blind-box page using demo fixtures without wallet transactions.
 */
export function BlindBoxPage() {
  /** 当前演练阶段及已揭晓的样品。 / Current preview stage and the revealed sample. */
  const [stage, setStage] = useState<PreviewStage>("series");
  const [prizeIndex, setPrizeIndex] = useState<number | null>(null);
  /** 操作切换时将焦点移到新的阶段标题。 / Moves focus to the new stage heading after an action. */
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (stage !== "series") heading.current?.focus();
  }, [stage]);

  /** 开启新的本地演练，清除上一轮结果。 / Starts a fresh local preview and clears the earlier result. */
  function startPreview() {
    setPrizeIndex(null);
    setStage("review");
  }

  /** 本地选择一个样品展示结果，资金和库存由后续交易流程处理。 / Picks one fixture locally for the UI preview. */
  function revealPreview() {
    if (!prizes.length) return;
    setPrizeIndex(Math.floor(Math.random() * prizes.length));
    setStage("revealed");
  }

  /** 结果只在这一轮演练里展示。 / The result exists only within this preview round. */
  const prize = prizeIndex === null ? null : prizes[prizeIndex];
  const stageIndex = steps.findIndex((step) => step.stage === stage);

  if (stage === "series") {
    return (
      <section className="blind-box-page" aria-labelledby="blind-box-title">
        <Link className="blind-box-back" to="/market">← 返回市场</Link>
        <div className="blind-box-hero">
          <div className="blind-box-hero__copy">
            <p className="blind-box-label">潮玩盲盒 · 演示系列</p>
            <h1 id="blind-box-title">{demoSeries.title}</h1>
            <p>每盒对应一件在库潮玩。先体验核对订单和开箱的界面。</p>
            <dl className="blind-box-facts">
              <div><dt>演示单价</dt><dd>{price} <small>SOL</small></dd></div>
              <div><dt>样品款式</dt><dd>{prizes.length} <small>款</small></dd></div>
            </dl>
            <button className="blind-box-button" type="button" onClick={startPreview} disabled={!prizes.length}>
              体验盲盒流程 <span aria-hidden="true">→</span>
            </button>
          </div>
          <img className="blind-box-hero__photo" src={poster} alt="邮差潮玩和盲盒外包装的演示照片" />
        </div>
        <section className="blind-box-lineup" aria-labelledby="blind-box-lineup-title">
          <h2 id="blind-box-lineup-title">可能看到的款式</h2>
          <ul className="blind-box-lineup__grid">
            {prizes.map((item, index) => (
              <li key={item.fixtureId}>
                <div className="blind-box-photo" data-art={index} aria-hidden="true" />
                <div className="blind-box-lineup__caption"><strong>{item.title}</strong><span>{item.condition}</span></div>
              </li>
            ))}
          </ul>
        </section>
      </section>
    );
  }

  return (
    <section className="blind-box-page" aria-labelledby="blind-box-preview-title">
      <button type="button" className="blind-box-back blind-box-back--button" onClick={() => setStage("series")}>
        ← 返回盲盒系列
      </button>
      <ol className="blind-box-steps" aria-label="盲盒演示进度">
        {steps.map(({ stage: step, label }, index) => (
          <li key={step} aria-current={step === stage ? "step" : undefined} data-complete={index < stageIndex}>
            {label}
          </li>
        ))}
      </ol>
      <div className="blind-box-preview">
        {stage === "revealed" && prize ? (
          <div className="blind-box-photo blind-box-photo--result" data-art={prizeIndex} aria-hidden="true" />
        ) : (
          <img className="blind-box-preview__photo" src={poster} alt="盲盒系列的样例包装和潮玩" />
        )}
        <div className="blind-box-preview__copy">
          <p className="blind-box-label">本地演示</p>
          <h1 id="blind-box-preview-title" tabIndex={-1} ref={heading}>
            {stage === "review" ? "核对样例订单" : stage === "sealed" ? "样例订单待开箱" : prize?.title}
          </h1>
          {stage === "review" ? (
            <>
              <dl className="blind-box-preview__fields">
                <div><dt>系列</dt><dd>{demoSeries.title}</dd></div>
                <div><dt>数量</dt><dd>1 盒</dd></div>
                <div><dt>模拟金额</dt><dd>{price} SOL</dd></div>
              </dl>
              <p>本次体验使用演示数据，钱包和实际库存均不参与。</p>
              <button className="blind-box-button" type="button" onClick={() => setStage("sealed")}>确认样例订单</button>
            </>
          ) : stage === "sealed" ? (
            <>
              <p>打开这笔演示订单，查看奖池中的一个样例款式。</p>
              <button className="blind-box-button" type="button" onClick={revealPreview}>演示开箱</button>
            </>
          ) : prize && (
            <>
              <p>{prize.condition}。正式开放后，开出的 NFT 会进入对应钱包的「我的收藏」。</p>
              <dl className="blind-box-preview__fields"><div><dt>样例编号</dt><dd>{prize.fixtureId}</dd></div></dl>
              <button className="blind-box-button" type="button" onClick={startPreview}>再体验一次</button>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
