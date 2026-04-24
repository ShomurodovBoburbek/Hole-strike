const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

let width, height;

function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = width;
    canvas.height = height;
}

window.addEventListener('resize', resize);
resize();

const config = { frictionAir: 0.015 };

// Multi-player config
const playerColors = ['#66fcf1', '#f50057', '#ffd600', '#00e676'];
let playersCount = 0;
let currentPlayerIndex = 0;
let scores = [];
let turnShotFired = false;

let gameState = {
    level: 1,
    state: 'WAITING' // WAITING, PLAYING, TRANSITIONING
};

let lastTime = performance.now();

// --- Vector Math ---
class Vec2 {
    constructor(x, y) { this.x = x; this.y = y; }
    add(v) { return new Vec2(this.x + v.x, this.y + v.y); }
    sub(v) { return new Vec2(this.x - v.x, this.y - v.y); }
    mult(n) { return new Vec2(this.x * n, this.y * n); }
    mag() { return Math.hypot(this.x, this.y); }
    normalize() {
        const m = this.mag();
        return m === 0 ? new Vec2(0, 0) : new Vec2(this.x / m, this.y / m);
    }
    dot(v) { return this.x * v.x + this.y * v.y; }
    copy() { return new Vec2(this.x, this.y); }
}

// --- Entities ---
class Ball {
    constructor(x, y, radius, color) {
        this.pos = new Vec2(x, y);
        this.vel = new Vec2(0, 0);
        this.radius = radius;
        this.mass = 1;
        this.restitution = 0.6; 
        this.inHole = false;
        this.color = color;
    }
    update(dt) {
        if (this.inHole) return;
        this.vel = this.vel.mult(1 - config.frictionAir);
        if (this.vel.mag() < 15) {
            this.vel = new Vec2(0, 0);
        }
        this.pos = this.pos.add(this.vel.mult(dt));
    }
    draw(ctx) {
        ctx.save();
        ctx.translate(this.pos.x, this.pos.y);
        
        ctx.beginPath();
        ctx.arc(0, 0, this.radius, 0, Math.PI * 2);
        ctx.fillStyle = '#1a1a1d';
        ctx.fill();
        
        // Colored stroke for visibility
        ctx.lineWidth = 3;
        ctx.strokeStyle = this.color;
        ctx.shadowBlur = 10;
        ctx.shadowColor = this.color;
        ctx.stroke();
        ctx.shadowBlur = 0; // reset

        // Carbon fiber pattern effect using clip
        ctx.clip();
        ctx.beginPath();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
        ctx.lineWidth = 1;
        const step = 4;
        for (let i = -this.radius; i <= this.radius; i += step) {
            ctx.moveTo(i, -this.radius);
            ctx.lineTo(i + this.radius, this.radius);
            ctx.moveTo(-this.radius, i);
            ctx.lineTo(this.radius, i + this.radius);
        }
        ctx.stroke();

        ctx.restore();
    }
}

class Segment {
    constructor(x1, y1, x2, y2) {
        this.a = new Vec2(x1, y1);
        this.b = new Vec2(x2, y2);
    }
    draw(ctx) {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.7)';
        ctx.shadowBlur = 10;
        ctx.shadowOffsetX = 8;
        ctx.shadowOffsetY = 8;

        ctx.beginPath();
        ctx.moveTo(this.a.x, this.a.y);
        ctx.lineTo(this.b.x, this.b.y);
        ctx.strokeStyle = '#66fcf1';
        ctx.lineWidth = 6;
        ctx.lineCap = 'round';
        ctx.stroke();
        
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 0;
    }
}

class Spinner {
    constructor(x, y, length, angularVelocity) {
        this.center = new Vec2(x, y);
        this.length = length;
        this.angle = 0;
        this.angularVelocity = angularVelocity;
        
        this.segLength = length / 2;
        this.segs = [
            new Segment(0,0,0,0),
            new Segment(0,0,0,0)
        ];
        this.updateAABB();
    }
    update(dt) {
        this.angle += this.angularVelocity * dt;
        this.updateAABB();
    }
    updateAABB() {
        const cos = Math.cos(this.angle);
        const sin = Math.sin(this.angle);
        const dx1 = cos * this.segLength;
        const dy1 = sin * this.segLength;
        const dx2 = -sin * this.segLength;
        const dy2 = cos * this.segLength;
        
        this.segs[0].a = this.center.add(new Vec2(dx1, dy1));
        this.segs[0].b = this.center.sub(new Vec2(dx1, dy1));
        
        this.segs[1].a = this.center.add(new Vec2(dx2, dy2));
        this.segs[1].b = this.center.sub(new Vec2(dx2, dy2));
    }
    draw(ctx) {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.7)';
        ctx.shadowBlur = 10;
        ctx.shadowOffsetX = 8;
        ctx.shadowOffsetY = 8;
        
        for(let s of this.segs) s.draw(ctx);
        ctx.beginPath();
        ctx.arc(this.center.x, this.center.y, 8, 0, Math.PI * 2);
        ctx.fillStyle = '#66fcf1';
        ctx.fill();
        
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 0;
    }
}

// --- Collisions --- 

function resolveCollisionSegment(ball, seg) {
    const ab = seg.b.sub(seg.a);
    const ap = ball.pos.sub(seg.a);
    
    let t = ap.dot(ab) / ab.dot(ab);
    t = Math.max(0, Math.min(1, t)); 
    
    const closest = seg.a.add(ab.mult(t));
    const distanceVec = ball.pos.sub(closest);
    const distanceSq = distanceVec.dot(distanceVec);
    
    if (distanceSq < ball.radius * ball.radius) {
        const distance = Math.sqrt(distanceSq);
        const normal = distance === 0 ? new Vec2(0, -1) : distanceVec.normalize();
        
        const penetration = ball.radius - distance;
        ball.pos = ball.pos.add(normal.mult(penetration));
        
        const velAlongNormal = ball.vel.dot(normal);
        if (velAlongNormal > 0) return; 
        
        const j = -(1 + ball.restitution) * velAlongNormal;
        ball.vel = ball.vel.add(normal.mult(j));
    }
}

function resolveCollisionCircle(b1, b2) {
    if (b1.inHole || b2.inHole) return;
    const distanceVec = b2.pos.sub(b1.pos);
    const distanceSq = distanceVec.dot(distanceVec);
    const minDist = b1.radius + b2.radius;
    
    if (distanceSq < minDist * minDist && distanceSq > 0) {
        const distance = Math.sqrt(distanceSq);
        const normal = distanceVec.normalize();
        const overlap = minDist - distance;
        
        b1.pos = b1.pos.sub(normal.mult(overlap / 2));
        b2.pos = b2.pos.add(normal.mult(overlap / 2));
        
        const relVel = b2.vel.sub(b1.vel);
        const velAlongNormal = relVel.dot(normal);
        if (velAlongNormal > 0) return;
        
        const restitution = Math.min(b1.restitution, b2.restitution);
        const j = -(1 + restitution) * velAlongNormal / (1/b1.mass + 1/b2.mass);
        
        const impulse = normal.mult(j);
        b1.vel = b1.vel.sub(impulse.mult(1/b1.mass));
        b2.vel = b2.vel.add(impulse.mult(1/b2.mass));
    }
}

// Global Entities
let balls = [];
let levelSegments = [];
let spinners = [];
let holePos = new Vec2(400, 400);
const holeRadius = 22;

function startGame(num) {
    playersCount = num;
    document.getElementById('start-screen').style.display = 'none';
    
    scores = Array(num).fill(0);
    currentPlayerIndex = 0;
    turnShotFired = false;
    
    document.getElementById('scoreboard').style.display = 'flex';
    updateScoreboardUI();
    setInstruction();
    
    gameState.state = 'PLAYING';
    generateLevel();
}

function updateScoreboardUI() {
    const sb = document.getElementById('scoreboard');
    sb.innerHTML = '';
    for(let i=0; i<playersCount; i++) {
        const div = document.createElement('div');
        div.className = 'player-score' + (i === currentPlayerIndex ? ' active-turn' : '');
        div.style.color = playerColors[i];
        div.style.borderColor = playerColors[i];
        div.innerText = `P${i+1}: ${scores[i]}`;
        sb.appendChild(div);
    }
}

function setInstruction() {
    const inst = document.getElementById('start-instruction');
    inst.innerText = `Player ${currentPlayerIndex + 1}'s Turn! Swipe to Aim.`;
    inst.style.color = playerColors[currentPlayerIndex];
    inst.style.display = 'block';
}

function winLevel(winningPlayerIndex) {
    if (gameState.state === 'TRANSITIONING') return;
    gameState.state = 'TRANSITIONING';
    
    scores[winningPlayerIndex]++;
    updateScoreboardUI();
    
    const overlay = document.getElementById('level-overlay');
    const text = document.getElementById('transition-text');
    text.innerText = `Level ${gameState.level + 1}`;
    overlay.classList.add('active');
    
    setTimeout(() => {
        gameState.level++;
        document.getElementById('level-display').innerText = `Level ${gameState.level}`;
        
        // Reset turn index to winner
        currentPlayerIndex = winningPlayerIndex;
        turnShotFired = false;
        
        generateLevel();
        updateScoreboardUI();
        setInstruction();
        
        overlay.classList.remove('active');
        gameState.state = 'PLAYING';
    }, 1500);
}

function generateLevel() {
    levelSegments = []; // Removed outer wall segments from generation manually
    spinners = [];
    balls = [];

    const buffer = 100;
    let bx, by, hx, hy;
    
    if (gameState.level === 1) {
        bx = width / 2; by = height - 150;
        hx = width / 2; hy = 150;
    } else {
        do {
            bx = buffer + Math.random() * (width - 2*buffer);
            by = buffer + Math.random() * (height - 2*buffer);
            hx = buffer + Math.random() * (width - 2*buffer);
            hy = buffer + Math.random() * (height - 2*buffer);
        } while(new Vec2(bx, by).sub(new Vec2(hx, hy)).mag() < Math.max(width, height) * 0.4);
    }
    
    holePos = new Vec2(hx, hy);
    
    // Spawn players strictly aligned horizontally
    const startX = bx - ((playersCount - 1) * 35) / 2;
    for (let i = 0; i < playersCount; i++) {
        balls.push(new Ball(startX + (i * 35), by, 15, playerColors[i]));
    }
    
    if (gameState.level > 1) {
        const numWalls = Math.min(25, Math.floor(gameState.level / 2));
        for (let i = 0; i < numWalls; i++) {
            createRandomWall(bx, by);
        }
        
        if (gameState.level >= 4) {
            const numSpinners = Math.min(15, Math.floor((gameState.level - 3) / 2));
            for(let i=0; i<numSpinners; i++) {
                createRandomSpinner(bx, by);
            }
        }
    }
}

function createRandomWall(bx, by) {
    let attempts = 0;
    while(attempts < 50) {
        attempts++;
        const cx = 50 + Math.random() * (width - 100);
        const cy = 50 + Math.random() * (height - 100);
        
        if (new Vec2(cx, cy).sub(new Vec2(bx, by)).mag() < 120) continue;
        if (new Vec2(cx, cy).sub(holePos).mag() < 120) continue;
        
        const len = 50 + Math.random() * 150;
        const angle = Math.random() * Math.PI;
        const dx = Math.cos(angle) * len/2;
        const dy = Math.sin(angle) * len/2;
        
        levelSegments.push(new Segment(cx - dx, cy - dy, cx + dx, cy + dy));
        break;
    }
}

function createRandomSpinner(bx, by) {
    let attempts = 0;
    while(attempts < 50) {
        attempts++;
        const cx = 50 + Math.random() * (width - 100);
        const cy = 50 + Math.random() * (height - 100);
        
        const len = 80 + Math.random() * 120;
        
        if (new Vec2(cx, cy).sub(new Vec2(bx, by)).mag() < len/2 + 80) continue;
        if (new Vec2(cx, cy).sub(holePos).mag() < len/2 + 80) continue;
        
        const speed = (0.5 + Math.random() * 2) * (Math.random() > 0.5 ? 1 : -1);
        spinners.push(new Spinner(cx, cy, len, speed));
        break;
    }
}

// Game Loop
function gameLoop(timestamp) {
    const deltaTime = Math.min(timestamp - lastTime, 50) / 1000; 
    lastTime = timestamp;

    update(deltaTime);
    render(ctx);

    requestAnimationFrame(gameLoop);
}

function checkTurnLogic() {
    if (!turnShotFired) return;
    
    let allStopped = true;
    for(let b of balls) {
        if (!b.inHole && b.vel.mag() > 0) {
            allStopped = false;
            break;
        }
    }
    
    if (allStopped) {
        turnShotFired = false;
        
        // Find next active player
        let nextIndex = currentPlayerIndex;
        for (let i = 0; i < playersCount; i++) {
            nextIndex = (nextIndex + 1) % playersCount;
            if (!balls[nextIndex].inHole) {
                currentPlayerIndex = nextIndex;
                updateScoreboardUI();
                setInstruction();
                return;
            }
        }
    }
}

function update(dt) {
    if (gameState.state !== 'PLAYING') return;
    
    for (let b of balls) b.update(dt);
    for (let sp of spinners) sp.update(dt);

    // Hard clamp to screen boundaries to prevent teleporting outside
    for (let b of balls) {
        if (b.pos.x < b.radius) { b.pos.x = b.radius; b.vel.x *= -b.restitution; }
        if (b.pos.x > width - b.radius) { b.pos.x = width - b.radius; b.vel.x *= -b.restitution; }
        if (b.pos.y < b.radius) { b.pos.y = b.radius; b.vel.y *= -b.restitution; }
        if (b.pos.y > height - b.radius) { b.pos.y = height - b.radius; b.vel.y *= -b.restitution; }
    }

    // Ball-Wall collisions
    for (let b of balls) {
        for (let seg of levelSegments) resolveCollisionSegment(b, seg);
        for (let sp of spinners) {
            for (let seg of sp.segs) resolveCollisionSegment(b, seg);
        }
    }
    
    // Ball-Ball collisions
    for (let i = 0; i < balls.length; i++) {
        for (let j = i + 1; j < balls.length; j++) {
            resolveCollisionCircle(balls[i], balls[j]);
        }
    }
    
    // Hole detection
    for (let i = 0; i < balls.length; i++) {
        let b = balls[i];
        if (!b.inHole) {
            const distHole = b.pos.sub(holePos).mag();
            if (distHole < holeRadius && b.vel.mag() < 800) {
                b.inHole = true;
                b.vel = new Vec2(0, 0);
                b.pos = holePos.copy();
                document.getElementById('start-instruction').style.display = 'none';
                winLevel(i);
                return; // Stop update as level transitions
            }
        }
    }
    
    checkTurnLogic();
}

function render(ctx) {
    ctx.clearRect(0, 0, width, height);
    
    if (gameState.state === 'WAITING') return;

    ctx.beginPath();
    ctx.arc(holePos.x, holePos.y, holeRadius, 0, Math.PI * 2);
    ctx.fillStyle = '#111';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#c500ff';
    ctx.shadowBlur = 15;
    ctx.shadowColor = '#c500ff';
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Draw manual borders mapping the actual clamped screen area
    ctx.strokeStyle = '#66fcf1';
    ctx.lineWidth = 10;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.7)';
    ctx.shadowBlur = 15;
    ctx.strokeRect(0, 0, width, height);
    ctx.shadowBlur = 0;

    for (let seg of levelSegments) seg.draw(ctx);
    for (let sp of spinners) sp.draw(ctx);

    // Aiming trajectory for current player
    const currBall = balls[currentPlayerIndex];
    if (typeof isDragging !== 'undefined' && isDragging && currBall && !currBall.inHole && !turnShotFired) {
        const dragVec = dragStart.sub(dragCurrent);
        const distance = Math.min(dragVec.mag(), 300);
        
        if (distance > 10) {
            const dir = dragVec.normalize();
            const endpoint = currBall.pos.add(dir.mult(distance * 1.5));
            
            ctx.beginPath();
            ctx.moveTo(currBall.pos.x, currBall.pos.y);
            ctx.lineTo(endpoint.x, endpoint.y);
            
            ctx.strokeStyle = playerColors[currentPlayerIndex];
            ctx.lineWidth = 4;
            ctx.setLineDash([15, 10]);
            ctx.stroke();
            ctx.setLineDash([]);
            
            ctx.beginPath();
            ctx.arc(endpoint.x, endpoint.y, 6, 0, Math.PI * 2);
            ctx.fillStyle = playerColors[currentPlayerIndex];
            ctx.fill();
            
            // Re-draw current ball above line so it's clear
            currBall.draw(ctx);
        }
    }

    // Draw all balls (except in hole)
    for (let b of balls) {
        if (!b.inHole) b.draw(ctx);
    }
}

// Input Handling
let isDragging = false;
let dragStart = new Vec2(0, 0);
let dragCurrent = new Vec2(0, 0);

window.addEventListener('pointerdown', (e) => {
    if (gameState.state !== 'PLAYING' || turnShotFired) return;
    const currBall = balls[currentPlayerIndex];
    if (!currBall || currBall.inHole || currBall.vel.mag() > 25) return;
    
    isDragging = true;
    dragStart = new Vec2(e.clientX, e.clientY);
    dragCurrent = dragStart.copy();
});

window.addEventListener('pointermove', (e) => {
    if (!isDragging) return;
    dragCurrent = new Vec2(e.clientX, e.clientY);
});

window.addEventListener('pointerup', (e) => {
    if (!isDragging) return;
    isDragging = false;
    
    const dragVec = dragStart.sub(dragCurrent);
    let power = dragVec.mult(5.5);
    const maxPower = 1800; 
    
    if (power.mag() > maxPower) {
        power = power.normalize().mult(maxPower);
    }
    
    if (power.mag() > 50) {
        balls[currentPlayerIndex].vel = power;
        turnShotFired = true;
        document.getElementById('start-instruction').style.display = 'none';
    }
});

// Start loop immediately to draw bounds if waiting
requestAnimationFrame(gameLoop);
