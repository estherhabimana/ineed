const form = document.getElementById('ask-form')
const modeSelect = document.getElementById('mode');
const questionInput = document.getElementById('question');
const sendButton = document.getElementById('send');
const errorText = document.getElementById('error');

const results = document.getElementById('results')
const resultsTitle = document.getElementById('results-title')
const controls = document.getElementById('controls')
const filterSelect = document.getElementById('filter')
const sortSelect = document.getElementById('sort')
const progress = document.getElementById('progress')
const pointsList = document.getElementById('points')
const emptyText = document.getElementById('empty')
const warningText = document.getElementById('warning')
const followUpButton = document.getElementById('follow-up')
const servedBy = document.getElementById('served-by')

const TYPE_LABELS = {tool: 'Tool', material: 'Material'}

let answer = null;
let ticked = new Set()

async function ask(mode, question) {
    question = question.replace(/\s+/g, ' ').trim()
    if (question.length<3){
        showError('Type a task first')
        questionInput.focus()
        return
    }

    showError('')
    sendButton.disabled = true;
    sendButton.textContent = 'Thinking....';


    try{
        const response = await fetch('/api/ask', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({mode, question})
        });
        const data = await response.json().catch(() =>({}))

        if(!response.ok) throw new Error(data.error || 'Something went wrong, try again')

        answer = data
        ticked = new Set()
        showAnswer()
    }catch(err){
        showError(err instanceof TypeError ? 'couldnot reach server, check connection' : err.message)
        
    }finally{
        sendButton.disabled = false;
        sendButton.textContent = "Send"
    }
}

function showError(message){
    errorText.textContent = message;
}

function showAnswer(){
    modeSelect.value = answer.mode;
    questionInput.value = answer.question
    resultsTitle.textContent = `I need ${answer.mode} ${answer.question}`

    // filter and sort for tools, knowledge steps in order
    controls.hidden = answer.mode !== 'tools';
    filterSelect.value = 'all';
    sortSelect.value = 'priority';

    warningText.hidden = !answer.warning;
    warningText.textContent = answer.warning ? `Warning: ${answer.warning}` : '';

    followUpButton.hidden = !answer.followUp;
    followUpButton.textContent = `Next: I need ${answer.mode} ${answer.followUp} →`;

    servedBy.textContent = answer.server? `Answered by ${answer.server}` : '';

    results.hidden = false;
    drawPoints()
}

// yayyyy
function drawPoints(){
    let list = answer.points.map((point, index) => ({...point, index}))
    if(answer.mode === 'tools'){
        if(filterSelect.value !== 'all'){
            list = list.filter((p) => p.type === filterSelect.value) 
        }
        if(sortSelect.value === 'name'){
            list.sort((a,b) => a.title.localeCompare(b.title))
        }else{
            const rank = (p) => (p.priority === 'must-have'? 0:1)
            list.sort((a,b) => rank(a) - rank(b) || a.index - b.index)
        }
    }

    pointsList.replaceChildren(...list.map(makePoint))

    emptyText.hidden = list.length > 0
    emptyText.textContent = answer.points.length === 0 ? 'no points for this one, try another task' : 'nothing matches this filter'
    updateProgress()
}

function makePoint(point) {
    const item = document.createElement('li')
    item.className = 'point'
    item.classList.toggle('done', ticked.has(point.index))
    const label = document.createElement('label')
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.checked = ticked.has(point.index)
    box.addEventListener('change', () =>{
        if(box.checked) ticked.add(point.index)
        else ticked.delete(point.index)
        drawPoints()
    })


    const title = document.createElement('strong');
    title.textContent = answer.mode === 'knowledge' ? `${point.index + 1}. ${point.title}` : point.title;
    label.append(box, title);

    const detail = document.createElement('p');
    detail.textContent = point.detail;
    item.append(label, detail);

    if(answer.mode === 'tools') {
        const tags = document.createElement('small')
        const priority = point.priority === 'must-have' ? 'must-have' : 'nice-to-have'
        tags.textContent = `${TYPE_LABELS[point.type] || 'Tool'} · ${priority}`
        item.append(tags)
    }
    return item;
}

function updateProgress() {
  const total = answer.points.length;
  const done = ticked.size;
  if (total === 0) progress.textContent = '';
  else if (answer.mode === 'tools') progress.textContent = `${total - done} of ${total} still needed. Tick what you already have.`;
  else progress.textContent = `${done} of ${total} steps done.`;
}

form.addEventListener('submit', (event) => {
    event.preventDefault()
    ask(modeSelect.value, questionInput.value)
})

questionInput.addEventListener('input', () => showError(''))
filterSelect.addEventListener('change', drawPoints)
sortSelect.addEventListener('change', drawPoints)
followUpButton.addEventListener('click', () => ask(answer.mode, answer.followUp))