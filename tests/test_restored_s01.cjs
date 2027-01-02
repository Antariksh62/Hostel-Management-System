/* Dedicated loopback fixture only. Launch the QA replica set, API and Vite first.
 * Set S01_QA_SIGNING_KEY to the isolated API's signing key and CHROMEDRIVER to its local binary.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const mongoose = require("../backend/node_modules/mongoose");
const jwt = require("../backend/node_modules/jsonwebtoken");
const { io } = require("../frontend-react/node_modules/socket.io-client");
const { Builder, By } = require("selenium-webdriver");
const chrome = require("selenium-webdriver/chrome");

const api = "http://127.0.0.1:5518";
const web = "http://127.0.0.1:5517";
const run = Date.now().toString();
const dir = path.resolve(__dirname, "../reports/end-to-end-testing/restored-s01", run);
const evidence = { run, accounts: {}, requests: [], sockets: [], results: {}, records: {} };
const sockets = [];
const users = {};
let db, driver, report, media, legacy, linked, department;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const token = user => jwt.sign({ id: user._id, role: user.role, email: user.email, token_type: "access" },
    process.env.S01_QA_SIGNING_KEY, { expiresIn: "20m" });
async function request(who, method, endpoint, body, expected = 200, headers = {}) {
    const form = body instanceof FormData;
    const res = await fetch(api + endpoint, { method, headers: {
        Authorization: "Bearer " + token(users[who]), ...(body && !form ? {"Content-Type":"application/json"} : {}), ...headers
    }, body: body === undefined ? undefined : form ? body : JSON.stringify(body) });
    evidence.requests.push({ who, method, endpoint, status: res.status });
    const data = res.headers.get("content-type")?.includes("application/json") ? await res.json() : null;
    assert.ok([expected].flat().includes(res.status), [who, method, endpoint, res.status, data?.message].join(" "));
    return data;
}
async function account(label, role, extra = {}) {
    const student = role === "STUDENT";
    const name = "QA " + label;
    const user = {_id:new mongoose.Types.ObjectId(), role, name, fullName:name, profileComplete:true, isActive:true,
        email:`s01.${label}.${run}@${student ? "ms.pict.edu" : "example.test"}`, ...extra};
    if (student) Object.assign(user, {doorNumber:"101", prn:label+run, isHostelResident:true,hostelAdmissionStatus:"ACTIVE"});
    await db.collection("users").insertOne(user);
    if (student) await db.collection("studentrosters").insertOne({ email:user.email, prn:user.prn, doorNumber:"101",
        name, registrationStatus:"REGISTERED",admissionStatus:"APPROVED", institution:"PICT" });
    users[label] = user;
    evidence.accounts[label] = {email:user.email, role, room:user.doorNumber, floors:user.assignedFloors};
}
async function connectSocket(who) {
    const socket = io(api, { auth:{token:token(users[who])}, transports:["websocket"], reconnection:false });
    sockets.push(socket);
    socket.onAny((event, payload) => evidence.sockets.push({who,event,ref:payload?.entityId || payload?.complaintId,
        title:payload?.title, room:payload?.room, category:payload?.category}));
    await new Promise((ok,fail) => {socket.once("connect",ok); socket.once("connect_error",fail);});
}
async function screen(who, route, required, filename) {
    if (!driver) {
        let builder = new Builder().forBrowser("chrome").setChromeOptions(new chrome.Options().addArguments("--window-size=1440,960"));
        if (process.env.CHROMEDRIVER) builder = builder.setChromeService(new chrome.ServiceBuilder(process.env.CHROMEDRIVER));
        driver = await builder.build();
    }
    await driver.get(web);
    await driver.executeScript("sessionStorage.setItem('token',arguments[0]);sessionStorage.setItem('user',arguments[1]);",
        token(users[who]),JSON.stringify({...users[who],id:String(users[who]._id)}));
    await driver.get(web+route);
    await driver.wait(async () => {
        const text = await driver.findElement(By.css("body")).getText();
        return required.every(t => text.includes(t));
    },12000, "Expected visible text: "+required.join(", "));
    fs.writeFileSync(path.join(dir,filename+".png"),await driver.takeScreenshot(),"base64");
}
async function liveCard(title, status, filename) {
    await driver.wait(async () => {
        for (const card of await driver.findElements(By.css('[role="button"]'))) {
            const lines = (await card.getText()).split("\n");
            if (lines.includes(title) && lines.includes(status)) return true;
        }
        return false;
    },15000,"Expected live student card "+status);
    fs.writeFileSync(path.join(dir,filename+".png"),await driver.takeScreenshot(),"base64");
}
async function test(id, fn) {
    try { await fn(); evidence.results[id]="PASS"; }
    catch(e) { evidence.results[id]="FAIL: "+e.message; }
    console.log(id,evidence.results[id]);
}
const complaint = () => db.collection("complaints").findOne({_id:new mongoose.Types.ObjectId(report)});
const notes = who => request(who,"GET","/api/notifications?limit=100");
const creation = n => n.title === "New Security complaint" && String(n.entityId || n.ref) === report;
const has = (rows,id) => rows.some(r=> String(r._id)===id);
async function main() {
    assert.ok(process.env.S01_QA_SIGNING_KEY);
    fs.mkdirSync(dir,{recursive:true});
    await mongoose.connect("mongodb://127.0.0.1:27183/hostelVisibleQA?replicaSet=hmsvisible");
    db=mongoose.connection.db;
    assert.equal((await db.admin().command({hello:1})).setName,"hmsvisible");
    department = await db.collection("departments").findOne({code:"SECURITY"});
    assert.ok(department && (await fetch(api+"/health")).ok, "Start and bootstrap the isolated QA API before running the suite");
    await account("reporter","STUDENT"); await account("roommate","STUDENT");
    await account("inside","WARDEN",{assignedFloors:["1"]}); await account("outside","WARDEN",{assignedFloors:["2"]});
    await account("peer","WARDEN",{assignedFloors:["1"]}); await account("head","HEADWARDEN");
    await account("incharge","INCHARGE"); await account("officer","SECURITY");
    await account("unrelated","STAFF");
    await Promise.all(["inside","outside","head","incharge","unrelated","roommate"].map(connectSocket));
    const before = {};
    const unread = async who => (await request(who,"GET","/api/notifications/unread-count")).unreadCount;
    for (const who of ["inside","outside","peer","head","incharge"]) before[who]=await unread(who);
    const title = "S01 safety check "+run;
    const fields = {title, description:"Synthetic lighting concern at the campus entrance",category:"General", departmentId:String(department._id)};
    const form = new FormData();
    for (const [k,v] of Object.entries(fields)) form.append(k,v);
    form.append("images",new Blob([Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aTTsAAAAASUVORK5CYII=","base64")],{type:"image/png"}),"qa.png");
    const headers = {"X-Idempotency-Key":"s01-"+run};
    const result = await request("reporter","POST","/api/complaints",form,201,headers);
    report = result.complaint._id; media = result.complaint.media[0].url;
    const initial = await complaint();
    evidence.records.initial = {id:report,status:initial.status,lifecycle:initial.lifecycleState,security:initial.isSecurity,desk:initial.securityDeskIntake};
    await test("S01-NEW-02",async()=>{
        const retry = await request("reporter","POST","/api/complaints",fields,[200,201],headers);
        assert.equal(retry.complaint._id,report);
        assert.equal(await db.collection("complaints").countDocuments({idempotencyKey:headers["X-Idempotency-Key"]}),1);
        await pause(400);
        const alerts=await db.collection("notifications").find({entityId:report,title:"New Security complaint"}).toArray();
        evidence.records.alerts=alerts.map(n=>({id:n._id,role:n.recipientRole,dedupKey:n.dedupKey}));
        assert.deepEqual(alerts.map(n=>n.recipientRole).sort(),["HEADWARDEN","INCHARGE","WARDEN"]);
        for (const who of ["inside","head","incharge"]) {
            assert.equal(evidence.sockets.filter(e=>e.who===who && e.event==="notification:new" && creation(e)).length,1);
            assert.equal((await notes(who)).notifications.filter(creation).length,1);
            assert.ok(await unread(who)>before[who]);
            await request(who,"GET","/api/complaints/"+report);
        }
        const notice=(await notes("inside")).notifications.find(creation);
        const count=await unread("inside"), peerCount=await unread("peer");
        await request("inside","PATCH","/api/notifications/"+notice._id+"/read");
        assert.equal(await unread("inside"),count-1);
        assert.equal(await unread("peer"),peerCount);
        assert.equal((await notes("peer")).notifications.find(creation).read,false);
    });
    await test("S01-NEW-03",async()=>{
        for(const [who,allowed] of [["inside",true],["outside",false]]) {
            assert.equal(has(await request(who,"GET","/api/complaints/all"),report),allowed);
            await request(who,"GET","/api/complaints/"+report,undefined,allowed?200:403);
            await request(who,"GET",media,undefined,allowed?200:403);
        }
        assert.equal((await notes("outside")).notifications.some(creation),false);
        assert.equal(await unread("outside"),before.outside);
        assert.ok(!evidence.sockets.some(e=>e.who==="outside" && (e.ref===report || e.room==="101")));
    });
    await test("S01-NEW-04",async()=>{
        assert.ok(initial.isSecurity && !initial.securityDeskIntake && !initial.securityAcknowledgedAt);
        assert.ok(!has((await request("officer","GET","/api/security/reports")).reports,report));
        assert.equal(await db.collection("securityincidents").countDocuments({sourceComplaintId:initial._id}),0);
    });
    await test("S01-PRIV-REG",async()=>{
        for(const who of ["roommate","unrelated"]) {
            await request(who,"GET","/api/complaints/"+report,undefined,403);
            await request(who,"GET",media,undefined,403);
            const list=await request(who,"GET",who==="roommate"?"/api/complaints/my-complaints":"/api/complaints/all");
            assert.ok(!has(list,report));
        }
        await request("inside","POST","/api/complaints/"+report+"/admin-note",{note:"S01 internal marker"});
        const detail=await request("reporter","GET","/api/complaints/"+report);
        assert.ok(!JSON.stringify(detail).includes("S01 internal marker"));
        const ar=await request("reporter","POST","/api/complaints",{title:"Synthetic confidential "+run,description:"Synthetic QA report",department:"ANTI_RAGGING",category:"Anti-Ragging"},201);
        assert.ok(ar.complaint.isConfidential && !ar.complaint.isSecurity);
        await pause(350);
        assert.equal(await db.collection("notifications").countDocuments({entityId:ar.complaint._id,recipientRole:"WARDEN"}),0);
        await request("inside","GET","/api/complaints/"+ar.complaint._id,undefined,403);
    });
    await test("S01-NEW-01",async()=>{
        assert.equal(initial.status,"Pending");
        await screen("reporter","/student-dashboard/complaints",[title,"Pending"],"new-pending");
        await account("handler","STAFF",{departmentId:department._id,dashboardPermissions:["SECURITY"],isAvailable:true,availabilityStatus:"AVAILABLE"});
        const job="/api/staff/complaint/"+report;
        await request("handler","POST",job+"/claim",{});
        await request("handler","POST",job+"/start",{});
        assert.equal((await complaint()).status,"In Progress");
        await liveCard(title,"In Progress","live-in-progress");
        await request("handler","POST",job+"/complete",{resolutionNote:"Inspection complete"});
        let doc=await complaint();
        assert.equal(doc.status,"Resolved");assert.equal(doc.lifecycleState,"AWAITING_STUDENT_CONFIRMATION");
        await request("reporter","POST","/api/complaints/"+report+"/feedback",{isSatisfied:false,text:"Follow-up inspection requested"});
        assert.equal((await complaint()).status,"Reopened");
        await liveCard(title,"Reopened","live-reopened");
        await request("handler","POST",job+"/start",{});
        await request("handler","POST",job+"/complete",{resolutionNote:"Follow-up inspection complete"});
        await request("reporter","POST","/api/complaints/"+report+"/feedback",{isSatisfied:true});
        doc=await complaint();assert.equal(doc.lifecycleState,"CONFIRMED");
        evidence.records.final={status:doc.status,lifecycle:doc.lifecycleState,history:doc.statusHistory.map(h=>h.status)};
        await screen("reporter","/student-dashboard/complaints",[title,"Resolved"],"new-resolved");
    });
    await test("S01-FLAGS",async()=>{
        for (const confidential of [false,true]) {
            const code=(confidential?"RESTRICTED_":"SAFETY_")+run;
            const custom={_id:new mongoose.Types.ObjectId(),name:code,code,isActive:true,
                flags:{securityDesk:true,confidential,requiresRoom:false,allowsNonResidents:true}};
            const categoryName="Category "+code;
            await db.collection("departments").insertOne(custom);
            await db.collection("complaintcategories").insertOne({name:categoryName, code,departmentId:custom._id,isActive:true});
            const {complaint:c}=await request("reporter","POST","/api/complaints",{title:categoryName,category:categoryName,description:"Synthetic category-only intake"},201);
            assert.equal(String(c.departmentId._id),String(custom._id));
            assert.equal(c.isSecurity,!confidential);
            assert.equal(c.isConfidential,confidential);
            const created=await db.collection("notifications").find({entityId:c._id,title:"New Security complaint"}).toArray();
            assert.equal(created.length,confidential?0:3);
            await request("inside","GET","/api/complaints/"+c._id,undefined,confidential?403:200);
            evidence.records[code]={id:c._id,department:custom._id,confidential,security:c.isSecurity,creationAlerts:created.length};
        }
    });
    await test("S01-OLD-01",async()=>{
        legacy={_id:new mongoose.Types.ObjectId(),title:"Earlier fixture "+run,category:"Security",description:"Historical test intake",doorNumber:"101",
            studentId:users.reporter._id,isSecurity:true,securityDeskIntake:true,securityAcknowledgedAt:new Date(),status:"Pending",createdAt:new Date()};
        linked={_id:new mongoose.Types.ObjectId(),sourceComplaintId:legacy._id,incidentNumber:"OLD-"+run,title:legacy.title,
            status:"INVESTIGATING",notes:[{note:"Original officer history"}],createdAt:new Date()};
        await db.collection("complaints").insertOne(legacy);await db.collection("securityincidents").insertOne(linked);
        const desk=(await request("officer","GET","/api/security/reports")).reports.find(r=>String(r._id)===String(legacy._id));
        assert.equal(desk.securityIncident.status,"INVESTIGATING");
        await screen("officer","/security-dashboard",["Earlier desk reports",legacy.title],"earlier-desk");
        await screen("reporter","/student-dashboard/complaints",[legacy.title,"Investigating"],"earlier-student");
        assert.deepEqual(await db.collection("complaints").findOne({_id:legacy._id}),legacy);
        assert.deepEqual(await db.collection("securityincidents").findOne({_id:linked._id}),linked);
        evidence.records.historical={complaint:legacy._id,incident:linked._id,unchanged:true};
    });
    await test("S01-S02-REG",async()=>{
        const {incident}=await request("officer","POST","/api/security/incidents",{title:"Patrol "+run,location:"East entrance",description:"QA standalone check"},201);
        const endpoint="/api/security/incidents/"+incident._id;
        await request("officer","PATCH",endpoint+"/status",{status:"INVESTIGATING"});
        await request("officer","POST",endpoint+"/notes",{note:"Area inspected"});
        await request("officer","PATCH",endpoint+"/status",{status:"RESOLVED",resolutionSummary:"Inspection complete"});
        const doc=await db.collection("securityincidents").findOne({_id:new mongoose.Types.ObjectId(incident._id)});
        assert.equal(doc.status,"RESOLVED");assert.equal(doc.notes.at(-1).note,"Area inspected");assert.ok(!doc.sourceComplaintId);
        evidence.records.standalone={id:incident._id,status:doc.status,notes:doc.notes.length};
    });
}
main().catch(e=>{evidence.error=e.message;console.error(e.message);}).finally(async()=>{
    for(const socket of sockets) socket.disconnect();
    if(driver) await driver.quit();
    if(users.handler) await db.collection("users").updateOne({_id:users.handler._id},{$set:{isAvailable:false}});
    await mongoose.disconnect();
    fs.writeFileSync(path.join(dir,"results.json"),JSON.stringify(evidence,null,2));
    console.log(dir);
    if(evidence.error || Object.values(evidence.results).some(r=>r!=="PASS")) process.exitCode=1;
});
