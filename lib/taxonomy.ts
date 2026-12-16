/**
 * One taxonomy for every archive, from the sciences through the humanities.
 * Each source's native categories (arXiv codes, bioRxiv/medRxiv subjects,
 * OpenAlex subfields) are mapped onto these topics; broad categories and
 * sources without categories are classified from their text.
 */
import { stem, tokenize } from './text';

export type Field = { id: string; label: string; blurb: string };
export type Topic = {
  id: string;
  field: string;
  label: string;
  arxiv?: string[];
  rxiv?: string[]; // bioRxiv / medRxiv subject names (lowercase)
  oa?: string[]; // OpenAlex subfield display names (lowercase)
  kw: string[];
};

export const FIELDS: Field[] = [
  { id: 'cs', label: 'Computer science', blurb: 'Machine learning, language, vision, systems, theory' },
  { id: 'math', label: 'Mathematics', blurb: 'Algebra, analysis, geometry, probability, combinatorics' },
  { id: 'phys', label: 'Physics', blurb: 'Condensed matter, quantum, high-energy, optics' },
  { id: 'astro', label: 'Astronomy & astrophysics', blurb: 'Cosmology, galaxies, stars, exoplanets' },
  { id: 'stat', label: 'Statistics', blurb: 'Methodology, theory, computation, applications' },
  { id: 'eess', label: 'Electrical engineering', blurb: 'Signal processing, control, audio, imaging' },
  { id: 'bio', label: 'Biology', blurb: 'Genomics, cell biology, ecology, evolution' },
  { id: 'neuro', label: 'Neuroscience', blurb: 'Systems, cognitive, computational, clinical' },
  { id: 'med', label: 'Medicine & health', blurb: 'Epidemiology, oncology, infectious disease, clinical' },
  { id: 'chem', label: 'Chemistry & materials', blurb: 'Materials, physical chemistry, synthesis, energy' },
  { id: 'econ', label: 'Economics & finance', blurb: 'Econometrics, theory, applied economics, finance' },
  { id: 'social', label: 'Psychology & social science', blurb: 'Psychology, cognition, sociology, education' },
  { id: 'earth', label: 'Earth & climate', blurb: 'Climate, geoscience, environment, space physics' },
  { id: 'hist', label: 'History & archaeology', blurb: 'Ancient to modern history, classics, history of science' },
  { id: 'lit', label: 'Literature & language', blurb: 'English and world literature, linguistics, writing' },
  { id: 'phil', label: 'Philosophy', blurb: 'Mind and knowledge, ethics, political philosophy, its history' },
  { id: 'theo', label: 'Theology & religion', blurb: 'Biblical studies, doctrine, church history, world religions' },
  { id: 'arts', label: 'Arts & music', blurb: 'Art history, music, film and theatre, museums' },
];

/** Fields of the humanities (the rest are sciences and social sciences). */
export const HUMANITIES = new Set(['hist', 'lit', 'phil', 'theo', 'arts']);

export const TOPICS: Topic[] = [
  // Computer science
  { id: 'cs.ml', field: 'cs', label: 'Machine learning', arxiv: ['cs.LG', 'stat.ML', 'cs.NE'], oa: ['artificial intelligence'], kw: ['machine learning', 'neural network', 'deep learning', 'reinforcement learning', 'representation learning', 'generalization', 'training', 'transformer', 'gradient descent'] },
  { id: 'cs.ai', field: 'cs', label: 'AI & agents', arxiv: ['cs.AI', 'cs.MA'], kw: ['agent', 'planning', 'reasoning', 'knowledge graph', 'multi-agent', 'tool use', 'llm agents'] },
  { id: 'cs.nlp', field: 'cs', label: 'Language & NLP', arxiv: ['cs.CL'], kw: ['language model', 'natural language', 'translation', 'question answering', 'llm', 'text', 'linguistic', 'tokens'] },
  { id: 'cs.cv', field: 'cs', label: 'Computer vision', arxiv: ['cs.CV'], oa: ['computer vision and pattern recognition'], kw: ['image', 'video', 'segmentation', 'object detection', '3d reconstruction', 'visual', 'diffusion model'] },
  { id: 'cs.ro', field: 'cs', label: 'Robotics', arxiv: ['cs.RO'], kw: ['robot', 'manipulation', 'locomotion', 'autonomous driving', 'navigation', 'grasping', 'humanoid'] },
  { id: 'cs.cr', field: 'cs', label: 'Security & privacy', arxiv: ['cs.CR'], kw: ['security', 'privacy', 'attack', 'adversarial', 'cryptography', 'malware', 'vulnerability', 'differential privacy'] },
  { id: 'cs.sys', field: 'cs', label: 'Systems & networking', arxiv: ['cs.DC', 'cs.OS', 'cs.PF', 'cs.AR', 'cs.NI', 'cs.ET', 'cs.OH', 'cs.CE'], oa: ['computer networks and communications', 'hardware and architecture', 'information systems'], kw: ['distributed', 'cloud', 'gpu', 'scheduling', 'network', 'latency', 'throughput', 'hardware', 'datacenter'] },
  { id: 'cs.se', field: 'cs', label: 'Software & programming languages', arxiv: ['cs.SE', 'cs.PL', 'cs.MS', 'cs.SC'], oa: ['software'], kw: ['software', 'program synthesis', 'code generation', 'compiler', 'type system', 'formal verification', 'testing', 'bugs'] },
  { id: 'cs.th', field: 'cs', label: 'Theory & algorithms', arxiv: ['cs.DS', 'cs.CC', 'cs.GT', 'cs.LO', 'cs.FL', 'cs.CG', 'cs.DM'], oa: ['computational theory and mathematics'], kw: ['algorithm', 'complexity', 'approximation', 'polynomial time', 'np-hard', 'game theory', 'lower bound'] },
  { id: 'cs.hci', field: 'cs', label: 'Human–computer interaction', arxiv: ['cs.HC'], oa: ['human-computer interaction'], kw: ['user study', 'interface', 'interaction design', 'participants', 'usability', 'visualization'] },
  { id: 'cs.cy', field: 'cs', label: 'Computing & society', arxiv: ['cs.CY', 'cs.SI'], kw: ['social media', 'misinformation', 'fairness', 'ai policy', 'ethics', 'online platforms'] },
  { id: 'cs.ir', field: 'cs', label: 'Retrieval & databases', arxiv: ['cs.IR', 'cs.DB', 'cs.DL'], kw: ['retrieval', 'recommendation', 'search engine', 'database', 'query', 'ranking'] },
  { id: 'cs.gr', field: 'cs', label: 'Graphics', arxiv: ['cs.GR', 'cs.MM'], oa: ['computer graphics and computer-aided design'], kw: ['rendering', 'mesh', 'animation', 'graphics', 'gaussian splatting', 'neural radiance'] },

  // Mathematics
  { id: 'math.alg', field: 'math', label: 'Algebra & number theory', arxiv: ['math.AG', 'math.AC', 'math.RA', 'math.GR', 'math.NT', 'math.RT', 'math.KT', 'math.QA', 'math.CT'], oa: ['algebra and number theory'], kw: ['algebra', 'group', 'ring', 'prime', 'number field', 'algebraic variety', 'representation theory', 'modular forms'] },
  { id: 'math.geo', field: 'math', label: 'Geometry & topology', arxiv: ['math.DG', 'math.GT', 'math.AT', 'math.GN', 'math.MG', 'math.SG'], oa: ['geometry and topology'], kw: ['manifold', 'topology', 'homology', 'curvature', 'knot', 'riemannian'] },
  { id: 'math.an', field: 'math', label: 'Analysis & PDE', arxiv: ['math.AP', 'math.CA', 'math.CV', 'math.FA', 'math.SP', 'math.OA', 'math.DS'], oa: ['analysis', 'applied mathematics'], kw: ['partial differential equation', 'operator', 'banach space', 'dynamical system', 'well-posedness', 'sobolev'] },
  { id: 'math.prob', field: 'math', label: 'Probability', arxiv: ['math.PR'], kw: ['stochastic', 'brownian motion', 'martingale', 'random walk', 'random matrix'] },
  { id: 'math.comb', field: 'math', label: 'Combinatorics & logic', arxiv: ['math.CO', 'math.LO', 'math.GM'], oa: ['discrete mathematics and combinatorics', 'logic'], kw: ['combinatorial', 'graph coloring', 'permutation', 'set theory', 'extremal'] },
  { id: 'math.opt', field: 'math', label: 'Optimization & control', arxiv: ['math.OC'], oa: ['control and optimization'], kw: ['optimization', 'convex', 'optimal control', 'convergence rate', 'nonconvex'] },
  { id: 'math.na', field: 'math', label: 'Numerical analysis', arxiv: ['math.NA', 'cs.NA'], oa: ['numerical analysis', 'computational mathematics'], kw: ['numerical', 'finite element', 'discretization', 'solver', 'error estimate'] },
  { id: 'math.mp', field: 'math', label: 'Mathematical physics', arxiv: ['math-ph', 'math.MP'], oa: ['mathematical physics'], kw: ['mathematical physics', 'hamiltonian', 'integrable', 'spectral'] },
  { id: 'math.it', field: 'math', label: 'Information theory', arxiv: ['cs.IT', 'math.IT'], kw: ['channel capacity', 'coding', 'information theory', 'entropy', 'mimo'] },

  // Physics
  { id: 'phys.cm', field: 'phys', label: 'Condensed matter', arxiv: ['cond-mat'], oa: ['condensed matter physics', 'electronic, optical and magnetic materials'], kw: ['superconductivity', 'magnetic', 'topological', 'electron', 'phonon', 'spin', 'lattice'] },
  { id: 'phys.quant', field: 'phys', label: 'Quantum physics', arxiv: ['quant-ph'], kw: ['quantum', 'qubit', 'entanglement', 'quantum computing', 'decoherence', 'quantum error correction'] },
  { id: 'phys.hep', field: 'phys', label: 'High-energy physics', arxiv: ['hep-th', 'hep-ph', 'hep-ex', 'hep-lat'], oa: ['nuclear and high energy physics'], kw: ['particle', 'collider', 'dark matter', 'gauge theory', 'string theory', 'neutrino', 'lhc'] },
  { id: 'phys.gr', field: 'phys', label: 'Gravitation & relativity', arxiv: ['gr-qc'], kw: ['gravitational waves', 'black hole', 'general relativity', 'spacetime'] },
  { id: 'phys.nucl', field: 'phys', label: 'Nuclear physics', arxiv: ['nucl-th', 'nucl-ex'], kw: ['nuclear', 'nuclei', 'nucleon', 'heavy-ion'] },
  { id: 'phys.optics', field: 'phys', label: 'Optics & photonics', arxiv: ['physics.optics'], oa: ['atomic and molecular physics, and optics'], kw: ['optical', 'photonic', 'laser', 'waveguide', 'metasurface'] },
  { id: 'phys.amo', field: 'phys', label: 'Atomic & molecular physics', arxiv: ['physics.atom-ph', 'physics.atm-clus'], kw: ['atomic', 'cold atoms', 'trapped ion', 'rydberg'] },
  { id: 'phys.flu', field: 'phys', label: 'Fluids & plasma', arxiv: ['physics.flu-dyn', 'physics.plasm-ph'], oa: ['fluid flow and transfer processes'], kw: ['turbulence', 'fluid', 'plasma', 'reynolds number', 'flow'] },
  { id: 'phys.nl', field: 'phys', label: 'Complex systems', arxiv: ['nlin', 'physics.soc-ph', 'physics.data-an'], oa: ['statistical and nonlinear physics'], kw: ['complex networks', 'chaos', 'nonlinear', 'synchronization', 'collective behavior'] },
  { id: 'phys.app', field: 'phys', label: 'Applied physics', arxiv: ['physics.app-ph', 'physics.ins-det', 'physics.acc-ph', 'physics.comp-ph', 'physics.class-ph', 'physics.gen-ph', 'physics.ed-ph', 'physics.pop-ph', 'physics.med-ph', 'physics'], oa: ['instrumentation', 'surfaces, coatings and films', 'radiation'], kw: ['device', 'detector', 'accelerator', 'simulation'] },

  // Astronomy
  { id: 'astro.co', field: 'astro', label: 'Cosmology', arxiv: ['astro-ph.CO'], kw: ['cosmological', 'dark energy', 'cosmic microwave background', 'large-scale structure', 'inflation'] },
  { id: 'astro.ga', field: 'astro', label: 'Galaxies', arxiv: ['astro-ph.GA', 'astro-ph'], oa: ['astronomy and astrophysics'], kw: ['galaxy', 'galaxies', 'milky way', 'interstellar', 'quasar'] },
  { id: 'astro.he', field: 'astro', label: 'High-energy astrophysics', arxiv: ['astro-ph.HE'], kw: ['gamma-ray', 'neutron star', 'supernova', 'x-ray', 'cosmic rays', 'fast radio burst'] },
  { id: 'astro.sr', field: 'astro', label: 'Stars & the Sun', arxiv: ['astro-ph.SR'], kw: ['stellar', 'solar', 'binary stars', 'star formation'] },
  { id: 'astro.ep', field: 'astro', label: 'Exoplanets & planetary science', arxiv: ['astro-ph.EP'], kw: ['exoplanet', 'planetary', 'asteroid', 'protoplanetary disk'] },
  { id: 'astro.im', field: 'astro', label: 'Instruments & surveys', arxiv: ['astro-ph.IM'], kw: ['telescope', 'instrument', 'survey', 'calibration'] },

  // Statistics
  { id: 'stat.me', field: 'stat', label: 'Statistical methodology', arxiv: ['stat.ME'], oa: ['statistics and probability'], kw: ['estimator', 'inference', 'bayesian', 'causal inference', 'regression', 'hypothesis testing'] },
  { id: 'stat.th', field: 'stat', label: 'Statistical theory', arxiv: ['stat.TH', 'math.ST'], kw: ['asymptotic', 'minimax', 'consistency', 'high-dimensional'] },
  { id: 'stat.ap', field: 'stat', label: 'Applied statistics', arxiv: ['stat.AP', 'stat.OT'], oa: ['statistics, probability and uncertainty'], kw: ['data analysis', 'survey data', 'statistical analysis'] },
  { id: 'stat.co', field: 'stat', label: 'Statistical computing', arxiv: ['stat.CO'], kw: ['monte carlo', 'mcmc', 'sampling', 'variational inference'] },

  // EESS
  { id: 'eess.sp', field: 'eess', label: 'Signal processing', arxiv: ['eess.SP'], oa: ['signal processing', 'electrical and electronic engineering'], kw: ['signal', 'wireless', 'radar', 'channel estimation', 'beamforming'] },
  { id: 'eess.as', field: 'eess', label: 'Audio & speech', arxiv: ['eess.AS', 'cs.SD'], kw: ['speech', 'audio', 'music', 'speaker', 'acoustic'] },
  { id: 'eess.iv', field: 'eess', label: 'Image & video processing', arxiv: ['eess.IV'], kw: ['imaging', 'image reconstruction', 'compression', 'denoising', 'super-resolution'] },
  { id: 'eess.sy', field: 'eess', label: 'Control systems', arxiv: ['eess.SY', 'cs.SY'], oa: ['control and systems engineering'], kw: ['control', 'controller', 'stability', 'power system', 'model predictive control'] },

  // Biology
  { id: 'bio.mol', field: 'bio', label: 'Molecular & cell biology', arxiv: ['q-bio.SC', 'q-bio.SC'], rxiv: ['biochemistry', 'cell biology', 'molecular biology'], oa: ['molecular biology', 'cell biology', 'biochemistry', 'biophysics'], kw: ['protein', 'cell', 'mitochondria', 'transcription', 'signaling pathway', 'membrane'] },
  { id: 'bio.gen', field: 'bio', label: 'Genetics & genomics', arxiv: ['q-bio.GN'], rxiv: ['genetics', 'genomics'], oa: ['genetics'], kw: ['genome', 'gene expression', 'sequencing', 'gwas', 'variant', 'crispr', 'single-cell'] },
  { id: 'bio.comp', field: 'bio', label: 'Computational & systems biology', arxiv: ['q-bio.QM', 'q-bio.MN', 'q-bio.OT'], rxiv: ['bioinformatics', 'systems biology'], kw: ['bioinformatics', 'computational biology', 'protein language model', 'pipeline', 'structure prediction'] },
  { id: 'bio.evo', field: 'bio', label: 'Ecology & evolution', arxiv: ['q-bio.PE'], rxiv: ['ecology', 'evolutionary biology', 'paleontology', 'zoology', 'animal behavior and cognition'], oa: ['ecology, evolution, behavior and systematics', 'ecology', 'animal science and zoology', 'aquatic science', 'insect science'], kw: ['species', 'evolution', 'population', 'ecological', 'biodiversity', 'phylogenetic'] },
  { id: 'bio.micro', field: 'bio', label: 'Microbiology & immunology', rxiv: ['microbiology', 'immunology'], oa: ['microbiology', 'immunology', 'virology', 'parasitology'], kw: ['bacteria', 'microbiome', 'immune', 't cell', 'antibody', 'virus', 'pathogen'] },
  { id: 'bio.dev', field: 'bio', label: 'Development & physiology', arxiv: ['q-bio.TO', 'q-bio.CB'], rxiv: ['developmental biology', 'physiology'], oa: ['developmental biology', 'physiology'], kw: ['development', 'embryo', 'tissue', 'stem cell', 'organoid', 'regeneration'] },
  { id: 'bio.plant', field: 'bio', label: 'Plant biology', rxiv: ['plant biology'], oa: ['plant science', 'agronomy and crop science', 'horticulture'], kw: ['plant', 'arabidopsis', 'crop', 'leaf', 'photosynthesis'] },
  { id: 'bio.eng', field: 'bio', label: 'Bioengineering & synthetic biology', rxiv: ['bioengineering', 'synthetic biology'], oa: ['biomedical engineering', 'bioengineering', 'biotechnology'], kw: ['engineered', 'synthetic biology', 'biomaterial', 'drug delivery', 'scaffold'] },
  { id: 'bio.struct', field: 'bio', label: 'Biophysics & structural biology', arxiv: ['q-bio.BM', 'physics.bio-ph'], rxiv: ['biophysics'], oa: ['structural biology'], kw: ['cryo-em', 'molecular dynamics', 'protein folding', 'binding', 'crystal structure'] },
  { id: 'bio.cancer', field: 'bio', label: 'Cancer biology', rxiv: ['cancer biology'], oa: ['cancer research'], kw: ['tumor', 'cancer', 'oncogenic', 'metastasis'] },
  { id: 'bio.pharm', field: 'bio', label: 'Pharmacology & toxicology', rxiv: ['pharmacology and toxicology', 'pathology', 'pharmacology and therapeutics', 'toxicology'], oa: ['pharmacology', 'toxicology', 'drug discovery', 'pharmaceutical science'], kw: ['drug', 'pharmacological', 'toxicity', 'inhibitor', 'pharmacokinetics'] },

  // Neuroscience
  { id: 'neuro.sys', field: 'neuro', label: 'Systems & cellular neuroscience', rxiv: ['neuroscience'], oa: ['cellular and molecular neuroscience', 'sensory systems', 'neuroscience (miscellaneous)', 'developmental neuroscience'], kw: ['neurons', 'cortex', 'synaptic', 'hippocampus', 'neural circuits', 'mice'] },
  { id: 'neuro.comp', field: 'neuro', label: 'Computational neuroscience', arxiv: ['q-bio.NC'], kw: ['neural coding', 'spiking', 'brain model', 'predictive coding', 'neural dynamics'] },
  { id: 'neuro.cog', field: 'neuro', label: 'Cognitive neuroscience', oa: ['cognitive neuroscience', 'behavioral neuroscience'], kw: ['fmri', 'eeg', 'cognition', 'working memory', 'perception', 'decision-making'] },
  { id: 'neuro.clin', field: 'neuro', label: 'Neurology & psychiatry', rxiv: ['neurology', 'psychiatry and clinical psychology', 'addiction medicine'], oa: ['neurology', 'psychiatry and mental health', 'clinical neurology', 'biological psychiatry'], kw: ['alzheimer', 'parkinson', 'depression', 'schizophrenia', 'stroke', 'dementia', 'epilepsy'] },

  // Medicine
  { id: 'med.epi', field: 'med', label: 'Epidemiology & public health', rxiv: ['epidemiology', 'public and global health', 'occupational and environmental health', 'health policy', 'health economics', 'health systems and quality improvement', 'primary care research', 'medical education', 'medical ethics'], oa: ['epidemiology', 'public health, environmental and occupational health', 'health policy', 'health (social science)'], kw: ['cohort', 'prevalence', 'mortality', 'public health', 'population-based', 'risk factors'] },
  { id: 'med.inf', field: 'med', label: 'Infectious disease', rxiv: ['infectious diseases', 'hiv aids', 'allergy and immunology'], oa: ['infectious diseases'], kw: ['infection', 'sars-cov-2', 'covid-19', 'vaccine', 'antimicrobial resistance', 'malaria', 'tuberculosis'] },
  { id: 'med.onc', field: 'med', label: 'Oncology', rxiv: ['oncology', 'hematology'], oa: ['oncology', 'hematology'], kw: ['cancer patients', 'chemotherapy', 'immunotherapy', 'survival', 'carcinoma'] },
  { id: 'med.cardio', field: 'med', label: 'Cardiometabolic health', rxiv: ['cardiovascular medicine', 'endocrinology', 'nutrition', 'nephrology'], oa: ['cardiology and cardiovascular medicine', 'endocrinology, diabetes and metabolism', 'nutrition and dietetics', 'nephrology'], kw: ['cardiovascular', 'diabetes', 'obesity', 'heart failure', 'blood pressure', 'kidney'] },
  { id: 'med.clin', field: 'med', label: 'Clinical medicine', rxiv: ['surgery', 'pediatrics', 'intensive care and critical care medicine', 'respiratory medicine', 'emergency medicine', 'obstetrics and gynecology', 'gastroenterology', 'rheumatology', 'dermatology', 'ophthalmology', 'orthopedics', 'urology', 'transplantation', 'anesthesia', 'geriatric medicine', 'pain medicine', 'palliative medicine', 'rehabilitation medicine and physical therapy', 'sports medicine', 'sexual and reproductive health', 'nursing', 'dentistry and oral medicine', 'otolaryngology', 'forensic medicine'], oa: ['surgery', 'pediatrics, perinatology and child health', 'pulmonary and respiratory medicine', 'critical care and intensive care medicine', 'gastroenterology', 'obstetrics and gynecology', 'general medicine'], kw: ['patients', 'clinical trial', 'randomized', 'surgery', 'treatment outcomes'] },
  { id: 'med.ai', field: 'med', label: 'Medical AI & informatics', rxiv: ['health informatics', 'radiology and imaging'], oa: ['health informatics', 'radiology, nuclear medicine and imaging'], kw: ['electronic health records', 'clinical prediction', 'medical imaging', 'diagnosis model'] },
  { id: 'med.gen', field: 'med', label: 'Genomic medicine', rxiv: ['genetic and genomic medicine'], oa: ['genetics (clinical)'], kw: ['polygenic', 'mendelian randomization', 'genetic variants', 'rare disease'] },

  // Chemistry & materials
  { id: 'chem.mat', field: 'chem', label: 'Materials science', arxiv: ['cond-mat.mtrl-sci'], oa: ['materials chemistry', 'polymers and plastics', 'ceramics and composites', 'metals and alloys', 'biomaterials'], kw: ['materials', 'alloy', 'thin film', 'perovskite', 'crystal', 'polymer'] },
  { id: 'chem.phys', field: 'chem', label: 'Physical & theoretical chemistry', arxiv: ['physics.chem-ph'], oa: ['physical and theoretical chemistry', 'spectroscopy'], kw: ['density functional theory', 'molecular', 'spectroscopy', 'reaction dynamics', 'quantum chemistry'] },
  { id: 'chem.syn', field: 'chem', label: 'Synthesis & catalysis', oa: ['organic chemistry', 'catalysis', 'inorganic chemistry', 'analytical chemistry'], kw: ['synthesis', 'catalyst', 'catalytic', 'ligand', 'organic', 'reaction'] },
  { id: 'chem.energy', field: 'chem', label: 'Energy & electrochemistry', oa: ['electrochemistry', 'renewable energy, sustainability and the environment', 'energy engineering and power technology', 'fuel technology'], kw: ['battery', 'electrolyte', 'electrochemical', 'solar cell', 'hydrogen'] },

  // Economics
  { id: 'econ.gn', field: 'econ', label: 'Economics', arxiv: ['econ.GN'], oa: ['economics and econometrics'], kw: ['labor market', 'policy', 'households', 'firms', 'trade', 'inflation'] },
  { id: 'econ.em', field: 'econ', label: 'Econometrics', arxiv: ['econ.EM'], kw: ['econometric', 'panel data', 'instrumental variable', 'treatment effect'] },
  { id: 'econ.th', field: 'econ', label: 'Economic theory', arxiv: ['econ.TH'], kw: ['equilibrium', 'mechanism design', 'auction', 'preferences', 'contracts'] },
  { id: 'econ.fin', field: 'econ', label: 'Finance', arxiv: ['q-fin'], oa: ['finance', 'accounting'], kw: ['asset pricing', 'portfolio', 'volatility', 'financial', 'stock', 'credit'] },

  // Social science
  { id: 'social.psych', field: 'social', label: 'Psychology', oa: ['social psychology', 'clinical psychology', 'developmental and educational psychology', 'applied psychology', 'general psychology'], kw: ['participants', 'psychological', 'wellbeing', 'personality', 'emotion', 'mental health'] },
  { id: 'social.cog', field: 'social', label: 'Cognitive science', oa: ['experimental and cognitive psychology'], kw: ['cognitive', 'language acquisition', 'reasoning', 'categorization', 'memory'] },
  { id: 'social.soc', field: 'social', label: 'Sociology & politics', oa: ['sociology and political science', 'political science and international relations', 'demography', 'anthropology', 'law', 'communication'], kw: ['social', 'political', 'inequality', 'migration', 'democracy', 'voters', 'gender'] },
  { id: 'social.edu', field: 'social', label: 'Education', oa: ['education'], kw: ['students', 'teachers', 'education', 'learning outcomes', 'school', 'curriculum'] },

  // Earth
  { id: 'earth.clim', field: 'earth', label: 'Climate & atmosphere', arxiv: ['physics.ao-ph'], oa: ['atmospheric science', 'global and planetary change', 'oceanography'], kw: ['climate', 'atmospheric', 'precipitation', 'warming', 'ocean', 'weather forecasting'] },
  { id: 'earth.geo', field: 'earth', label: 'Geoscience', arxiv: ['physics.geo-ph'], oa: ['geophysics', 'geology', 'geochemistry and petrology', 'earth-surface processes'], kw: ['seismic', 'earthquake', 'geological', 'mantle', 'sediment'] },
  { id: 'earth.env', field: 'earth', label: 'Environment & sustainability', oa: ['pollution', 'environmental engineering', 'ecology', 'water science and technology', 'waste management and disposal', 'environmental chemistry'], kw: ['environmental', 'pollution', 'sustainability', 'land use', 'carbon emissions', 'water quality'] },
  { id: 'earth.space', field: 'earth', label: 'Space physics', arxiv: ['physics.space-ph'], oa: ['space and planetary science'], kw: ['magnetosphere', 'ionosphere', 'solar wind', 'space weather'] },

  // History & archaeology. OpenAlex files most of this under one "History"
  // subfield, so the period is read from the text.
  { id: 'hist.anc', field: 'hist', label: 'Ancient history, classics & archaeology', oa: ['classics', 'archeology (arts and humanities)', 'archeology'], kw: ['ancient', 'antiquity', 'roman', 'greek', 'archaeological', 'excavation', 'bronze age', 'iron age', 'neolithic', 'inscription', 'classical'] },
  { id: 'hist.premod', field: 'hist', label: 'Medieval & early modern history', kw: ['medieval', 'middle ages', 'early modern', 'renaissance', 'manuscript', 'monastery', 'reformation', 'sixteenth century', 'seventeenth century', 'byzantine', 'ottoman'] },
  { id: 'hist.mod', field: 'hist', label: 'Modern history', kw: ['nineteenth century', 'twentieth century', 'colonial', 'empire', 'revolution', 'world war', 'cold war', 'archives', 'historiography', 'nation', 'soviet'] },
  { id: 'hist.sci', field: 'hist', label: 'History & philosophy of science', arxiv: ['physics.hist-ph', 'math.HO'], oa: ['history and philosophy of science'], kw: ['history of science', 'philosophy of science', 'history of medicine', 'scientific revolution', 'scientists', 'history of mathematics', 'epistemology of science'] },

  // Literature & language
  { id: 'lit.eng', field: 'lit', label: 'English & American literature', kw: ['shakespeare', 'shakespearean', 'victorian', 'elizabethan', 'english literature', 'american literature', 'english novel', 'american novel', 'british literature', 'irish', 'scottish', 'modernist', 'romantic', 'dickens', 'woolf', 'milton', 'chaucer', 'austen', 'joyce', 'faulkner', 'eliot', 'morrison'] },
  { id: 'lit.world', field: 'lit', label: 'World & comparative literature', kw: ['comparative literature', 'world literature', 'postcolonial', 'russian', 'french', 'german', 'chinese', 'japanese', 'arabic', 'persian', 'latin american', 'african', 'spanish', 'myth', 'folklore', 'translation'] },
  { id: 'lit.ling', field: 'lit', label: 'Linguistics', oa: ['language and linguistics', 'linguistics and language'], kw: ['syntax', 'semantics', 'phonology', 'morphology', 'pragmatics', 'corpus', 'discourse', 'dialect', 'grammar', 'sociolinguistic', 'lexical'] },
  { id: 'lit.write', field: 'lit', label: 'Writing, rhetoric & language teaching', kw: ['writing', 'rhetoric', 'composition', 'second language', 'efl', 'esl', 'l2', 'learners', 'language learning', 'english language teaching', 'academic writing', 'language proficiency', 'corrective feedback', 'teachers', 'pedagogy', 'literacy'] },

  // Philosophy
  { id: 'phil.mind', field: 'phil', label: 'Mind, knowledge & metaphysics', kw: ['consciousness', 'metaphysics', 'epistemology', 'philosophy of mind', 'knowledge', 'belief', 'free will', 'ontology', 'perception', 'reference'] },
  { id: 'phil.ethics', field: 'phil', label: 'Ethics & political philosophy', kw: ['moral', 'ethics', 'ethical', 'justice', 'normative', 'virtue', 'rights', 'political philosophy', 'obligation', 'liberalism', 'responsibility'] },
  { id: 'phil.hist', field: 'phil', label: 'History of philosophy', kw: ['kant', 'aristotle', 'plato', 'hegel', 'heidegger', 'nietzsche', 'descartes', 'hume', 'phenomenology', 'wittgenstein', 'spinoza', 'aquinas'] },

  // Theology & religion
  { id: 'theo.bib', field: 'theo', label: 'Biblical studies', kw: ['biblical', 'bible', 'gospel', 'gospels', 'old testament', 'new testament', 'hebrew bible', 'exegesis', 'psalms', 'pauline', 'paul', 'genesis', 'torah', 'septuagint', 'second temple', 'hermeneutics', 'prophets', 'apostle', 'dead sea scrolls', 'jerusalem', 'israelite', 'deuteronomy', 'isaiah', 'synoptic', 'proverbs', 'pentateuch', 'epistle', 'wisdom literature'] },
  { id: 'theo.sys', field: 'theo', label: 'Systematic & philosophical theology', kw: ['theology', 'theological', 'doctrine', 'trinity', 'christology', 'god', 'divine', 'revelation', 'eschatology', 'ecclesiology', 'theism', 'philosophy of religion', 'soteriology', 'atonement', 'incarnation'] },
  { id: 'theo.hist', field: 'theo', label: 'Church history & historical theology', kw: ['church history', 'patristic', 'church fathers', 'early christian', 'early church', 'augustine', 'aquinas', 'luther', 'calvin', 'reformed', 'puritan', 'council of', 'medieval theology', 'historical theology', 'missionaries'] },
  { id: 'theo.prac', field: 'theo', label: 'Practical theology & Christian ethics', kw: ['pastoral', 'ministry', 'liturgy', 'liturgical', 'worship', 'preaching', 'spirituality', 'congregation', 'congregations', 'missiology', 'missionary', 'missionaries', 'chaplaincy', 'christian ethics', 'discipleship', 'practical theology', 'faith communities'] },
  { id: 'theo.rel', field: 'theo', label: 'Religious studies & world religions', oa: ['religious studies'], kw: ['religious', 'religion', 'islam', 'islamic', 'muslim', 'buddhist', 'buddhism', 'hindu', 'judaism', 'jewish', 'ritual', 'sacred', 'pilgrimage', 'interfaith', 'secularism', 'quran', 'sociology of religion'] },

  // Arts & music
  { id: 'arts.visual', field: 'arts', label: 'Art history & visual culture', kw: ['painting', 'art history', 'artist', 'artwork', 'sculpture', 'exhibition', 'photography', 'iconography', 'visual culture', 'architecture'] },
  { id: 'arts.music', field: 'arts', label: 'Music', oa: ['music'], kw: ['music', 'musical', 'composer', 'song', 'opera', 'musicology', 'performance practice', 'jazz', 'orchestra'] },
  { id: 'arts.perf', field: 'arts', label: 'Film, media & performance', oa: ['cultural studies'], kw: ['film', 'cinema', 'theatre', 'theater', 'performance', 'dance', 'television', 'screen', 'media', 'popular culture'] },
  { id: 'arts.heritage', field: 'arts', label: 'Museums & heritage', oa: ['museology', 'conservation'], kw: ['museum', 'heritage', 'conservation', 'curator', 'cultural heritage', 'collection', 'restoration', 'digital archive'] },
];

export const DEFAULT_TOPIC: Record<string, string> = {
  cs: 'cs.ai', math: 'math.an', phys: 'phys.app', astro: 'astro.ga', stat: 'stat.me', eess: 'eess.sp',
  bio: 'bio.mol', neuro: 'neuro.sys', med: 'med.clin', chem: 'chem.syn', econ: 'econ.gn', social: 'social.psych', earth: 'earth.env',
  hist: 'hist.mod', lit: 'lit.world', phil: 'phil.mind', theo: 'theo.sys', arts: 'arts.visual',
};

export const TOPIC_BY_ID = new Map(TOPICS.map((t) => [t.id, t]));
export const FIELD_BY_ID = new Map(FIELDS.map((f) => [f.id, f]));

export function topicLabel(id: string): string {
  return TOPIC_BY_ID.get(id)?.label ?? id;
}
export function topicField(id: string): string | undefined {
  return TOPIC_BY_ID.get(id)?.field;
}
export function topicsOfField(field: string): Topic[] {
  return TOPICS.filter((t) => t.field === field);
}

const normLabel = (s: string) =>
  s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const LABEL_STOP = new Set(['and', 'of', 'the', 'in', 'for', 'a', 'an', 'on', 'to', 'studies', 'study', 'research']);
// Same word or close variant: "theological" finds "theology", "hist" finds "history".
const wordLike = (q: string, w: string) => w.startsWith(q) || (q.length >= 6 && w.length >= 6 && q.slice(0, 6) === w.slice(0, 6));

/**
 * Fields and topics a search names. A label matches when every word of the
 * query finds a word in it; a topic also matches when the whole query is one
 * of its keywords ("dark matter", "septuagint").
 */
export function matchTopics(q: string, limit = 8): { fields: Field[]; topics: Topic[] } {
  const nq = normLabel(q);
  const words = nq.split(' ').filter((w) => w && !LABEL_STOP.has(w));
  if (nq.length < 3 || !words.length || words.length > 5) return { fields: [], topics: [] };
  const labelHit = (label: string) => {
    const lw = normLabel(label).split(' ');
    return words.every((q) => lw.some((w) => wordLike(q, w)));
  };
  const fields = FIELDS.filter((f) => labelHit(f.label));
  const byLabel = TOPICS.filter((t) => labelHit(t.label));
  const byKeyword = TOPICS.filter((t) => !byLabel.includes(t) && t.kw.some((k) => normLabel(k) === nq));
  return { fields: fields.slice(0, 4), topics: [...byLabel, ...byKeyword].slice(0, limit) };
}

// ---- Native category → topic lookups -------------------------------------

const arxivExact = new Map<string, string[]>();
const arxivPrefix: [string, string][] = [];
const rxivMap = new Map<string, string>();
const oaMap = new Map<string, string>();
for (const t of TOPICS) {
  for (const c of t.arxiv ?? []) {
    if (c.includes('.') || c.includes('-') || /^[a-z]+$/.test(c)) {
      const list = arxivExact.get(c) ?? [];
      list.push(t.id);
      arxivExact.set(c, list);
    }
    if (!c.includes('.')) arxivPrefix.push([c, t.id]);
  }
  for (const s of t.rxiv ?? []) rxivMap.set(s, t.id);
  for (const s of t.oa ?? []) if (!oaMap.has(s)) oaMap.set(s, t.id);
}
// cond-mat.mtrl-sci belongs to both materials and condensed matter.
arxivExact.set('cond-mat.mtrl-sci', ['chem.mat', 'phys.cm']);

export function topicsFromArxiv(categories: string[]): string[] {
  const out: string[] = [];
  for (const c of categories) {
    let ids = arxivExact.get(c);
    if (!ids) {
      const base = c.split('.')[0];
      const p = arxivPrefix.find(([prefix]) => prefix === base);
      ids = p ? [p[1]] : undefined;
    }
    for (const id of ids ?? []) if (!out.includes(id)) out.push(id);
  }
  return out;
}

export function topicFromRxivSubject(subject: string): string | undefined {
  return rxivMap.get(subject.trim().toLowerCase());
}

export function topicFromOpenAlexSubfield(name: string | undefined | null): string | undefined {
  if (!name) return undefined;
  return oaMap.get(name.trim().toLowerCase());
}

// OpenAlex field ids → our fields (used as hints for text classification).
export const OPENALEX_FIELDS: Record<string, string> = {
  '17': 'cs', '26': 'math', '31': 'phys', '13': 'bio', '11': 'bio', '24': 'bio', '30': 'bio', '27': 'med', '29': 'med',
  '35': 'med', '36': 'med', '28': 'neuro', '16': 'chem', '25': 'chem', '21': 'chem', '20': 'econ', '32': 'social',
  '33': 'social', '12': 'hist', '19': 'earth', '23': 'earth', '22': 'eess', '15': 'chem', '18': 'econ', '14': 'econ',
};

// OpenAlex subfields that name a broad area rather than a topic: the fields
// whose topics the text is matched against, and the topic to use when it
// doesn't say. Theology is often filed under History or Philosophy.
export const OPENALEX_SUBFIELD_FIELD: Record<string, [fields: string[], fallback: string]> = {
  '1202': [['hist', 'theo'], 'hist.mod'], '1204': [['hist'], 'hist.anc'], '1205': [['hist'], 'hist.anc'], '1207': [['hist'], 'hist.sci'],
  '1208': [['lit'], 'lit.world'], '1203': [['lit'], 'lit.ling'], '3310': [['lit'], 'lit.ling'],
  '1211': [['phil', 'theo'], 'phil.mind'], '1212': [['theo'], 'theo.rel'],
  '1213': [['arts'], 'arts.visual'], '1210': [['arts'], 'arts.music'], '1209': [['arts'], 'arts.heritage'], '1206': [['arts'], 'arts.heritage'], '3316': [['arts'], 'arts.perf'],
};

// ---- Text classifier for sources without categories ----------------------

type KwIndex = { topic: string; field: string; uni: string[]; bi: string[] }[];
let kwIndex: KwIndex | null = null;

function buildIndex(): KwIndex {
  return TOPICS.map((t) => {
    const uni: string[] = [];
    const bi: string[] = [];
    for (const phrase of t.kw) {
      const toks = tokenize(phrase).filter((x): x is { s: string; w: string } => x !== null).map((x) => x.s);
      if (toks.length === 1) uni.push(toks[0]);
      else for (let i = 0; i + 1 < toks.length; i++) bi.push(`${toks[i]}_${toks[i + 1]}`);
    }
    return { topic: t.id, field: t.field, uni, bi };
  });
}

/**
 * Picks one or two topics from the text. `hintFields` narrows the search to
 * fields the source is known to cover.
 */
export function classifyText(title: string, abstract: string, hintFields?: string[], fallback?: string): string[] {
  kwIndex ??= buildIndex();
  const tset = new Set<string>();
  const aset = new Set<string>();
  const collect = (text: string, set: Set<string>) => {
    const toks = tokenize(text);
    let prev: string | null = null;
    for (const t of toks) {
      if (!t) {
        prev = null;
        continue;
      }
      set.add(t.s);
      if (prev) set.add(`${prev}_${t.s}`);
      prev = t.s;
    }
  };
  collect(title, tset);
  collect(abstract, aset);
  const scores: [string, number][] = [];
  for (const entry of kwIndex) {
    if (hintFields && hintFields.length && !hintFields.includes(entry.field)) continue;
    let s = 0;
    for (const u of entry.uni) s += (aset.has(u) ? 1 : 0) + (tset.has(u) ? 1.5 : 0);
    for (const b of entry.bi) s += (aset.has(b) ? 2 : 0) + (tset.has(b) ? 2.5 : 0);
    if (s > 0) scores.push([entry.topic, s]);
  }
  scores.sort((a, b) => b[1] - a[1]);
  if (!scores.length || scores[0][1] < 2) {
    if (fallback) return [fallback];
    const f = hintFields?.[0];
    return f ? [DEFAULT_TOPIC[f]] : [];
  }
  const out = [scores[0][0]];
  if (scores[1] && scores[1][1] >= scores[0][1] * 0.75) out.push(scores[1][0]);
  return out;
}

export function stemKeyword(k: string): string[] {
  const toks = tokenize(k).filter((x): x is { s: string; w: string } => x !== null).map((x) => x.s);
  if (toks.length <= 1) return toks;
  const out: string[] = [];
  for (let i = 0; i + 1 < toks.length; i++) out.push(`${toks[i]}_${toks[i + 1]}`);
  return out;
}

export { stem };
