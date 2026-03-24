/**
 * app.js - Main Controller for Research Hub
 */

// --- State Management ---
const state = {
  activeFilter: 'all', // 'all', 'mecfs', 'fibro', 'bookmarked'
  articles: [],        // Holds fetched PubMed articles
  isLoading: false,
  savedIds: JSON.parse(localStorage.getItem('savedPubMedIds')) || []
};

// --- DOM Elements ---
const DOM = {
  feed: document.getElementById('article-feed'),
  loader: document.getElementById('loader'),
  emptyState: document.getElementById('empty-state'),
  emptyStateMsg: document.getElementById('empty-state-msg'),
  pageTitle: document.getElementById('page-title'),
  feedStats: document.getElementById('feed-stats'),
  navItems: document.querySelectorAll('.nav-item'),
  btnExport: document.getElementById('btn-export-digest'),
  yearCheckboxes: document.querySelectorAll('.year-checkbox'),
  topicCheckboxes: document.querySelectorAll('.topic-checkbox')
};

const TOPIC_QUERIES = {
  blood: '("blood" OR "biomarker" OR "plasma" OR "serum" OR "diagnostic")',
  brain: '("brain" OR "neuroinflammation" OR "neurological" OR "cognitive" OR "central nervous system")',
  viral: '("virus" OR "viral" OR "immune" OR "autoimmune" OR "T-cell" OR "cytokine" OR "infection")',
  metabolic: '("mitochondria" OR "metabolic" OR "energy" OR "ATP" OR "metabolism")'
};

// --- PubMed API Config ---
// e.g. "Myalgic Encephalomyelitis" OR "Chronic Fatigue Syndrome"
const QUERIES = {
  mecfs: '"Myalgic Encephalomyelitis" OR "Chronic Fatigue Syndrome"',
  fibro: '"Fibromyalgia"'
};
const BASE_URL = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';

/**
 * Initialization Event Listener
 */
document.addEventListener('DOMContentLoaded', () => {
  setupEventListeners();
  fetchAndRenderFeed('all');
});

/**
 * Wire up UI interactions
 */
function setupEventListeners() {
  DOM.navItems.forEach(item => {
    item.addEventListener('click', (e) => {
      // 1. Update Active styling
      DOM.navItems.forEach(n => n.classList.remove('active'));
      const target = e.currentTarget;
      target.classList.add('active');

      // 2. Trigger fetch/render based on filter
      const filter = target.getAttribute('data-filter');
      handleNavigation(filter);
    });
  });

  // Filter by year listeners
  DOM.yearCheckboxes.forEach(cb => {
    cb.addEventListener('change', () => {
      // Don't refetch if on bookmarks page
      if (state.activeFilter !== 'bookmarked') {
        fetchAndRenderFeed(state.activeFilter);
      }
    });
  });

  // Filter by topic listeners
  DOM.topicCheckboxes.forEach(cb => {
    cb.addEventListener('change', () => {
      if (state.activeFilter !== 'bookmarked') {
        fetchAndRenderFeed(state.activeFilter);
      }
    });
  });

  // Delegated event listener for dynamic "Read More" and Bookmarks
  DOM.feed.addEventListener('click', (e) => {
    // Handle Bookmark click
    const bookmarkBtn = e.target.closest('.btn-bookmark');
    if (bookmarkBtn) {
      const id = bookmarkBtn.getAttribute('data-id');
      toggleBookmark(id, bookmarkBtn);
    }

    // Handle "Read More" click
    const readMoreBtn = e.target.closest('.read-more');
    if (readMoreBtn) {
      const abstractEl = readMoreBtn.previousElementSibling;
      abstractEl.classList.toggle('expanded');
      readMoreBtn.textContent = abstractEl.classList.contains('expanded') ? 'Show Less' : 'Read More';
    }
  });

  // Option 2 hook
  DOM.btnExport.addEventListener('click', () => {
    alert("Phase 2 Feature: This block will eventually structure a JSON/PDF payload of your bookmarked items and pass it to a Python/LLM digest engine.");
  });
}

/**
 * Handle sidebar clicks and update header UI
 */
function handleNavigation(filter) {
  if (state.activeFilter === filter && filter !== 'bookmarked') return; // Prevent double fetching
  
  state.activeFilter = filter;
  state.articles = []; // Clear feed
  
  switch(filter) {
    case 'all':
      DOM.pageTitle.textContent = "Latest Research";
      fetchAndRenderFeed('all');
      break;
    case 'mecfs':
      DOM.pageTitle.textContent = "ME/CFS Updates";
      fetchAndRenderFeed('mecfs');
      break;
    case 'fibro':
      DOM.pageTitle.textContent = "Fibromyalgia Updates";
      fetchAndRenderFeed('fibro');
      break;
    case 'bookmarked':
      DOM.pageTitle.textContent = "Saved Papers";
      renderBookmarks();
      break;
  }
}

/**
 * Fetch PubMed Data Pipeline
 */
async function fetchAndRenderFeed(type) {
  setLoading(true);
  
  try {
    let ids = [];
    
    // Calculate Year Filter
    const checkedYears = Array.from(DOM.yearCheckboxes)
      .filter(cb => cb.checked)
      .map(cb => `"${cb.value}"[PDAT]`);

    if (checkedYears.length === 0) {
      showEmptyState("Please select at least one year to view articles.");
      setLoading(false);
      return;
    }

    let yearFilter = "";
    if (checkedYears.length < DOM.yearCheckboxes.length) {
       yearFilter = ` AND (${checkedYears.join(' OR ')})`;
    }

    // Calculate Topic Filter
    const checkedTopics = Array.from(DOM.topicCheckboxes)
      .filter(cb => cb.checked)
      .map(cb => TOPIC_QUERIES[cb.value]);

    let topicFilter = "";
    if (checkedTopics.length > 0) {
      topicFilter = ` AND (${checkedTopics.join(' OR ')})`;
    }

    // Step 1: E-Search (Get IDs)
    if (type === 'all') {
      const [mecfsIds, fibroIds] = await Promise.all([
        fetchIds(QUERIES.mecfs, yearFilter, topicFilter, 10),
        fetchIds(QUERIES.fibro, yearFilter, topicFilter, 10)
      ]);
      // Interleave/combine arrays for a mixed feed
      ids = [...new Set([...mecfsIds, ...fibroIds])].sort(() => Math.random() - 0.5); 
    } else {
      ids = await fetchIds(QUERIES[type], yearFilter, topicFilter, 20);
    }

    if (ids.length === 0) throw new Error("No recent articles found.");

    // Step 2: E-Summary (Get Details for those IDs)
    const detailedArticles = await fetchDetails(ids);
    
    // Step 3: Inject Custom Badging Metadata based on search terms
    state.articles = detailedArticles.map(article => {
      const { subject, sample } = extractSubjectAndSample(article.title);
      const evidence = determineEvidenceLevel(article.pubtype);

      const standardTags = determineTags(article, type).map(t => ({
         label: t, 
         class: t === 'ME/CFS' ? 'badge-mecfs' : t === 'Fibromyalgia' ? 'badge-fibro' : 'badge-mecfs'
      }));

      // Assemble all badges
      const allTags = [...standardTags];
      if (evidence) allTags.push(evidence);
      if (subject) allTags.push(subject);
      if (sample) allTags.push(sample);

      return {
        ...article,
        displayBadges: allTags
      };
    });

    renderFeed(state.articles);

  } catch (error) {
    console.error("PubMed API Error:", error);
    showEmptyState(error.message);
  } finally {
    setLoading(false);
  }
}

// E-Utilities search
async function fetchIds(term, yearFilter, topicFilter, retmax=15) {
  const fullTerm = term + yearFilter + topicFilter;
  const url = `${BASE_URL}/esearch.fcgi?db=pubmed&term=${encodeURIComponent(fullTerm)}&retmode=json&retmax=${retmax}&sort=date`;
  const response = await fetch(url);
  const data = await response.json();
  return data.esearchresult.idlist || [];
}

// E-Utilities summary
async function fetchDetails(ids) {
  if (!ids || ids.length === 0) return [];
  const url = `${BASE_URL}/esummary.fcgi?db=pubmed&id=${ids.join(',')}&retmode=json`;
  const response = await fetch(url);
  const data = await response.json();
  
  const results = data.result;
  const articles = ids.map(id => results[id]);
  return articles.filter(a => a); // remove undefined
}

// Determine if the article leans ME/CFS or Fibro based on the title/abstract/source
function determineTags(article, queryType) {
  const tags = [];
  const combinedText = (article.title + " " + article.source).toLowerCase();
  
  if (queryType === 'all') {
    if (combinedText.includes('fatigue') || combinedText.includes('myalgic') || combinedText.includes('cfs')) tags.push('ME/CFS');
    if (combinedText.includes('fibromyalgia')) tags.push('Fibromyalgia');
  } else if (queryType === 'mecfs') {
    tags.push('ME/CFS');
  } else if (queryType === 'fibro') {
    tags.push('Fibromyalgia');
  }
  
  return tags.length ? tags : ['General'];
}

function determineEvidenceLevel(pubtypes) {
  if (!pubtypes || !Array.isArray(pubtypes)) return null;
  const typesText = pubtypes.join(' ').toLowerCase();

  if (typesText.includes('meta-analysis') || typesText.includes('systematic review')) {
    return { label: '🟢 Meta-Analysis', class: 'badge-meta' };
  }
  if (typesText.includes('randomized controlled trial') || typesText.includes('clinical trial')) {
    return { label: '🟡 Clinical Trial', class: 'badge-trial' };
  }
  if (typesText.includes('observational study') || typesText.includes('cohort study')) {
    return { label: '🟠 Observational', class: 'badge-obs' };
  }
  if (typesText.includes('case report') || typesText.includes('case studies')) {
    return { label: '🔴 Case Report', class: 'badge-case' };
  }
  if (typesText.includes('review')) {
    return { label: '🔵 Review', class: 'badge-human' }; 
  }
  return null;
}

function extractSubjectAndSample(title) {
  const t = title.toLowerCase();
  let subject = null;
  let sample = null;

  // Subject extraction
  if (t.includes('mice') || t.includes('mouse') || t.includes('rat') || t.includes('animal model')) {
    subject = { label: '🐁 Animal', class: 'badge-animal' };
  } else if (t.includes('in vitro') || t.includes('cell line') || t.includes('cultured')) {
    subject = { label: '🧫 In Vitro', class: 'badge-cell' };
  } else if (t.includes('patient') || t.includes('human') || t.includes('participant') || t.includes('women') || t.includes('men')) {
    subject = { label: '🧑 Human', class: 'badge-human' };
  }

  // Sample size extraction (simplified regex)
  const nMatch = t.match(/n\s*=\s*(\d+)/i);
  if (nMatch && nMatch[1]) {
    sample = { label: `n=${nMatch[1]}`, class: 'badge-sample' };
  } else {
    const pMatch = t.match(/(\d+)\s+(patients|participants|subjects|individuals|cases)/i);
    if (pMatch && pMatch[1]) {
      sample = { label: `n=${pMatch[1]}`, class: 'badge-sample' };
    }
  }

  return { subject, sample };
}

/**
 * Handle Bookmarks
 */
async function renderBookmarks() {
  setLoading(true);
  try {
    if (state.savedIds.length === 0) {
      showEmptyState("You haven't saved any papers yet.");
      setLoading(false);
      return;
    }
    
    const detailedArticles = await fetchDetails(state.savedIds);
    
    // Persist tags as 'Saved' / Retain badges
    state.articles = detailedArticles.map(article => {
      const { subject, sample } = extractSubjectAndSample(article.title);
      const evidence = determineEvidenceLevel(article.pubtype);
      const allTags = [{ label: 'Saved', class: 'badge-mecfs' }];
      if (evidence) allTags.push(evidence);
      if (subject) allTags.push(subject);
      if (sample) allTags.push(sample);

      return { ...article, displayBadges: allTags };
    });
    
    renderFeed(state.articles);
  } catch (e) {
    showEmptyState("Error loading saved items.");
  } finally {
    setLoading(false);
  }
}

function toggleBookmark(id, btnElement) {
  const index = state.savedIds.indexOf(id);
  if (index > -1) {
    // Remove
    state.savedIds.splice(index, 1);
    btnElement.classList.remove('active');
  } else {
    // Add
    state.savedIds.push(id);
    btnElement.classList.add('active');
  }
  localStorage.setItem('savedPubMedIds', JSON.stringify(state.savedIds));
  
  // Custom: if we unbookmark something WHILE on the bookmarked tab, remove it from DOM
  if (state.activeFilter === 'bookmarked' && index > -1) {
    const card = btnElement.closest('.article-card');
    card.style.opacity = '0';
    setTimeout(() => {
      card.remove();
      if (state.savedIds.length === 0) showEmptyState("You haven't saved any papers yet.");
    }, 300);
  }
}


/**
 * DOM Rendering logic
 */
function renderFeed(articles) {
  DOM.feed.innerHTML = ''; // Clear current feed
  
  if (!articles || articles.length === 0) {
    showEmptyState("No articles could be rendered.");
    return;
  }

  DOM.feedStats.textContent = `Showing ${articles.length} recent papers`;

  articles.forEach(article => {
    // Format authors
    const authorString = article.authors && article.authors.length 
      ? article.authors.map(a => a.name).slice(0, 3).join(', ') + (article.authors.length > 3 ? ' et al.' : '')
      : 'Unknown Authors';

    // Formatting PubDate safely
    let formattedDate = article.pubdate || 'Recent';

    // Tags rendering
    const tagsHTML = (article.displayBadges || []).map(badge => {
      return `<span class="badge ${badge.class}">${badge.label}</span>`;
    }).join('');

    // Is Bookmarked?
    const isSaved = state.savedIds.includes(article.uid);
    const bookmarkActive = isSaved ? 'active' : '';

    const card = document.createElement('div');
    card.className = 'article-card';
    card.innerHTML = `
      <div class="card-header">
        <div class="article-badges">
          ${tagsHTML}
        </div>
        <button class="btn-bookmark ${bookmarkActive}" data-id="${article.uid}" aria-label="Save Article">
           <!-- SVG Bookmark Icon -->
           <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/></svg>
        </button>
      </div>
      
      <h3 class="article-title">
        <a href="https://pubmed.ncbi.nlm.nih.gov/${article.uid}/" target="_blank" rel="noopener noreferrer">
          ${article.title}
        </a>
      </h3>
      
      <div class="article-meta">
        <span>${authorString}</span>
        <span>&bull;</span>
        <span>${article.source}</span>
        <span>&bull;</span>
        <span>${formattedDate}</span>
      </div>
      
      <!-- PubMed eSummary usually lacks the full abstract, but it might have snippets in sortpubdate. 
           We display whatever text is available or default to prompting them to click through. -->
      <div class="article-abstract">
        ${article.title} published in ${article.source}. Due to API limits without an NCBI Key, full abstracts require clicking the title to view on PubMed directly.
      </div>
      <button class="read-more hidden">Read More</button>
    `;

    DOM.feed.appendChild(card);
  });

  DOM.feed.classList.remove('hidden');
}


/**
 * Helper Visibility Functions
 */
function setLoading(isLoading) {
  state.isLoading = isLoading;
  if (isLoading) {
    DOM.loader.classList.remove('hidden');
    DOM.feed.classList.add('hidden');
    DOM.emptyState.classList.add('hidden');
    DOM.feedStats.textContent = 'Fetching...';
  } else {
    DOM.loader.classList.add('hidden');
  }
}

function showEmptyState(msg) {
  DOM.emptyStateMsg.textContent = msg;
  DOM.emptyState.classList.remove('hidden');
  DOM.feed.classList.add('hidden');
  DOM.feedStats.textContent = '';
}
