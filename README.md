# OECT Reservoir

Simulation study of a **physical reservoir computer built from parallel PEDOT:PSS OECTs**: can device-to-device variation stand in for additional fabrication conditions?

> **Question.** A reservoir needs devices whose time constants (τ) cover a range of timescales. Instead of fabricating many conditions (recipes), each with its own target τ, can we use only a few recipes and let the device-to-device variation that arises naturally within each recipe fill the τ range?

[한국어 README](README.ko.md)

> **Validation status (December 2026).**
> - **Experiment 1 (main):** I have independently checked the code and results.
> - **Experiment 2:** The simulation runs (new seeds and recipe layouts) use the same engine as Experiment 1. The hypothesis-testing analyses (H1–H3 and the threshold test) are being re-validated.
> - **Experiments 3–4:** Being re-validated.
>
> Findings from Experiments 2–4 may be revised.

| Folder | Contents |
|---|---|
| [`simulation/`](simulation) | Full simulation and analysis notebook (Experiments 1–4, Figures 1–21), with English comments and figures |
| [`service/`](service), [`service-python/`](service-python) | A companion web tool that applies the simulation's design rule to a measurement workflow (demo mode, secondary to this repository) |

---

## Approach

**Device model.** The simplified OECT model of Landry et al. (2024): ion relaxation on the gate side, `dV₁/dt = (V_G − V₁)/τ`, followed by saturation/linear output equations with the Table III parameters. The pinch-off voltage is set to `V_p = +0.6 V` to match PEDOT:PSS depletion-mode devices, with non-overlapping operating regions (Bernards & Malliaras, 2007).

**Reservoir.** 30 devices receive the same gate signal. Their outputs, with measurement noise added, are read out by ridge regression (train / validation / test split in time order).
- **MC** (memory capacity, primary metric): sum of R² for recalling the input 1–20 steps back
- **NARMA10** (secondary): prediction error on a nonlinear benchmark sequence
- **NL2**: diagnostic of nonlinear capacity

**Designs compared.**
- **Actual population:** 30 devices made with G recipes (G = 1, 3, 5, 10) whose nominal τ values span a design range of 2–100×, plus device-to-device variation in τ (CV 0–20%).
- **Ideal design:** every device has its own recipe (G = 30), with target τ values evenly spaced on a log scale over the same range and no variation.
- **G95:** the smallest number of recipes that reaches 95% of the ideal design's MC. Recipe savings are reported relative to the same layout **without** variation.

| Experiment | Purpose |
|---|---|
| 1. Main | Does variation improve performance (including the effect of measurement noise)? How far does it reduce G95? What explains the effect? |
| 2. Validation | Test the **max-gap** hypothesis from Experiment 1 on new seeds and new recipe layouts (uneven, random); hypotheses and thresholds fixed before running |
| 3. Kp·Vp variation | Do the conclusions hold when gain coefficient and pinch-off voltage also vary between devices? |
| 4. τ–Kp coupling | Do the conclusions hold when τ and maximum output move together (`Kp = Kp₀·(τ/τ₀)^β`)? |

![Recipe design and variation](simulation/figures/fig01_recipe_design.png)
*τ of the 30 devices: (a) 3 recipes without variation, (b) the same 3 recipes with 20% variation, (c) the ideal design with one recipe per device (design range 10×).*

## Key findings

- **Measurement noise matters.** Without noise, even 0.1% variation appears to raise MC sharply (1.56 → 2.93 for 3 recipes over a 10× range). With noise as small as 0.1%, most of that gain disappears. Variation helps only once it exceeds the measurement noise, so every comparison includes noise.

  ![MC vs variation and measurement noise](simulation/figures/fig04_noise_illusion.png)
- **Variation fills gaps; it does not beat the ideal design.** Compared with an ideal population spanning the same actual τ range, variation does not outperform it. Its role is to fill the gaps between the nominal τ values of the recipes.
- **Fewer recipes.** With nominal τ values evenly spaced on a log scale and variation above the noise, the number of recipes needed to reach 95% of the ideal design's MC fell roughly two- to threefold (1% noise, 20% variation: 10 → 3 recipes for 10× and 30× ranges, 10 → 5 for 100×).

  ![G95 per recipe layout](simulation/figures/fig13_g95_layouts.png)
  *Number of recipes needed (G95) at 1% noise for even, uneven and random layouts (Experiment 2). Top row: relative to the ideal design over the design range.*
- **The largest remaining gap explains performance.** The largest ratio between neighboring τ values (max gap) explained performance far better than common diversity measures of the reservoir state (effective rank, device-to-device correlation), which barely explained it at all. On new data, Spearman ρ = −0.76 to −0.83, and 82% of conditions with a max gap ≤1.5× were equivalent to the ideal design, versus none with a max gap above 2×.

  ![Explanatory power of candidate metrics](simulation/figures/fig11_candidate_metrics.png)
- **Uneven layouts need more.** When recipes were not evenly spaced, variation still reduced the number of recipes, but it needed to be larger, and a section left about 10× empty was not recovered even with 20% variation.
- The conclusions held with Kp/Vp variation (Experiment 3) and with τ–Kp coupling (Experiment 4).

Not every pre-registered test passed. In Experiment 2, a flexible model using all design variables explained performance better than max gap alone, and the thresholds derived from Experiment 1 were too strict at most noise levels. Details are at the end of the notebook.

**Limitations.** A simplified, nearly linear device model; only independent white noise per device; variation and noise levels are assumed rather than measured; parameter variations are independent of each other. The findings remain to be confirmed with real devices.

## Running the notebook

```bash
cd simulation
pip install -r requirements.txt
jupyter notebook OECT_reservoir_simulation.ipynb
```
1. Run once with `MODE = 'QUICK'` in the settings cell to check the code (a few minutes).
2. Switch to `MODE = 'FULL'` and run again (about 50 min on 2 cores). Results are saved incrementally to per-experiment CSV files, so an interrupted run resumes where it stopped.

The notebook is saved with its outputs, so all figures and tables can be viewed directly on GitHub. The original Korean version is in [`simulation/korean/`](simulation/korean).

---

## Companion tool: OECT Array Lab

A web tool that turns the simulation's design rule (max gap) into a lab workflow: register substrates and recipes → measure τ with a gate pulse → decide whether another recipe is needed (max gap ≤1.5× sufficient, >2× add one) → plan the τ of a new recipe → optionally benchmark MC and NARMA10 directly. It runs in **demo mode** with a simulated instrument; it is not connected to real equipment. The interface is in Korean.

- [`service/`](service): browser version (React + TypeScript). Open [`service/oect-array-lab.html`](service/oect-array-lab.html) directly; no installation needed.
- [`service-python/`](service-python): the same interface with all computation done by a Python server (FastAPI) using the notebook's engine. Tests confirm both versions give the same numbers.

---

## References
- Landry et al. (2024). Simplified OECT model and parameters (Table III).
- Bernards, D. A. & Malliaras, G. G. (2007). Steady-state and transient behavior of organic electrochemical transistors. *Advanced Functional Materials*, 17, 3538–3544.
