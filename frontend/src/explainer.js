export function renderExplainer(root) {
  root.innerHTML = `
    <article class="explainer">
      <h1>What this study is doing</h1>
      <p>When air flows around a moving car it pushes back. That resistance is
      summarised by the <strong>drag coefficient (Cd)</strong>. Engineers get Cd from
      <strong>computational fluid dynamics (CFD)</strong> — trusted, and hours per design.
      A <strong>surrogate</strong> learns from finished simulations and guesses drag for a
      new shape in milliseconds, so expensive CFD is saved for the designs that matter.</p>
      <p class="callout">This demo lets you poke the two honest halves of that trade-off:
      a 23-number spreadsheet (Studio) and a real 3D mesh (Gallery). They are different cars.</p>

      <h2>Point cloud</h2>
      <p>A 3D shape represented by thousands of dots on the surface — a digital dusting of
      points over the car. The neural net saw 4,096 dots per car. It is not told what
      “length” or “roofline” means; it has to learn which proportions matter.</p>

      <h2>Kriging</h2>
      <p>Kriging predicts the drag of a new design by blending the drag values of the most
      similar designs already tested, trusting close neighbours more than distant ones.
      It also reports its own uncertainty: confident near tested designs, unsure far from them.
      Machine-learning people call the same method a Gaussian Process. It is the textbook
      small-data default — and on this nearly linear problem, a plain linear model beat it.</p>

      <h2>The crossover</h2>
      <p>With about 50 cars, 14 simple measurements (length, width, areas, ratios) already
      explained most of the drag variation. The point-cloud network needed on the order of
      200 examples before it earned the extra machinery. Deep learning is not automatically
      better. It is a tool with an appetite, and data is the fuel.</p>

      <h2>Error bars and a useful “no”</h2>
      <p>A Bayesian linear model’s 90% interval caught the true Cd about 90% of the time —
      calibrated enough to decide whether a design can skip CFD. Active learning (letting the
      model pick the next simulation) did not beat random sampling here. On a near-linear
      surface, random already covers the useful ground.</p>

      <h2>Limits of this website</h2>
      <p>Sliders do not generate a true CFD mesh. The neural net is not running live
      (no GPU on the free-tier host). Gallery predictions are cached from the study.
      Kriging in the Studio was trained on 500 cars so the model stays small and fast.
      Dataset license: CC BY-NC 4.0.</p>
    </article>`;
}
