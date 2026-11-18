#!/usr/bin/env python3
"""在 Linux 上恢复 verify-fixed-judge-transfer.ts 的一次性 PostgreSQL/文件夹具。

prepare 只启动隔离恢复容器。verify 的输入为测试源容器、已完成的演练 schema、
本次演练的 /tmp 根目录、任务 UUID 及 prepare 输出的工作目录。cleanup 只接受
带有匹配容器 ID 和本次专用标签的目录。运行命令及参数见 --help。

    python3 verify-transfer-backup-restore.py prepare --source "$SOURCE_TEST_CONTAINER"
    python3 verify-transfer-backup-restore.py verify --directory "$RESTORE_DIRECTORY" \
        --source "$SOURCE_TEST_CONTAINER" --schema "$TRIAL_SCHEMA" \
        --assets "$TRANSFER_TRIAL_ROOT" --transfer "$TRANSFER_ID"
    python3 verify-transfer-backup-restore.py cleanup --directory "$RESTORE_DIRECTORY"

归档包含 pg_dump 自定义格式数据库包、从源端脱敏的 COPY 行、Judge 文件和冻结 Blob。
manifest.json 用 SHA-256 绑定所有分片。恢复使用原生外键，核对原有的评测结果。

"""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import tempfile
import time
import uuid

SOURCE_DB = "oi_manager_test_library_verified"
SOURCE_USER = "library_test"
NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_]*\Z")
SCHEMA = re.compile(r"e2e_transfer_[a-z0-9_]+\Z")
SOURCE = re.compile(r"oi-personal-library-test-[0-9]{8}(?:-[a-z0-9]+)?\Z")
RESTORE_DIR = re.compile(r"/tmp/oi-transfer-restore\.[a-zA-Z0-9_-]+\Z")
ASSET_DIR = re.compile(r"/tmp/oi-transfer-rehearsal-[a-zA-Z0-9]+\Z")
# 只为此独立演练恢复相关领域；凭据库、账户会话、外部平台配置、通用审计日志一律不导出。
TABLES = set("""
  User School Organization OrganizationMembership OrganizationMembershipRole OrganizationMembershipCapability
  OrganizationTeacherProfile PersonalLibraryUsage ProblemDataStatusProjection ProblemHackConfig
  TestdataInventoryEntry TestdataInventorySnapshot TestdataOperation
  Problem ProblemTransfer ProblemTransferAsset ProblemTransferEvent ProblemAssetExportGrant
  ProblemJudgeProgram ProblemJudgeProgramVersion ProblemJudgeProgramFixtureSet ProblemJudgeProgramVerificationJob
  ProblemJudgeProgramReview ProblemJudgeProgramAuditLog ProblemSemanticVerification
  TestdataFile TestdataObject ProblemTestcase ProblemJudgeHome JudgeNode ProblemJudgeHomeAuditLog
  ProblemTestSetSlot ProblemTestSetSlotCase ProblemTestSetSlotSubtask ProblemTestSetSlotDependency
  ProblemTestSetSlotGroup ProblemTestSetSlotGroupCase ProblemTestSetWriter ProblemTestSetReader
  ProblemTestSetReplica ProblemTestSetWriterEvent ProblemTestSetPromotionJob ProblemHomeInventory
  Submission JudgeRun JudgeAttempt BlobObject BlobReference
""".split())

def require(value, message):
    if not value:
        raise RuntimeError(message)

def call(args, data=None, stdout=subprocess.PIPE):
    return subprocess.run(args, input=data, stdout=stdout, check=True).stdout

def docker(*args, **kwargs):
    return call(["docker", *args], **kwargs)

def inspect(container, field):
    return docker("inspect", "--format", field, container).decode().strip()

def safe_dir(raw, pattern):
    p = Path(raw)
    require(pattern.fullmatch(str(p)) and p.is_dir() and p.resolve() == p, "隔离目录身份不符")
    return p

def prepare(source):
    require(SOURCE.fullmatch(source), "只允许独立试验库容器")
    directory = Path(tempfile.mkdtemp(prefix="oi-transfer-restore.", dir="/tmp"))
    name = "oi-transfer-restore-" + uuid.uuid4().hex[:12]
    image = inspect(source, "{{.Image}}")
    cid = docker("run", "--detach", "--network", "none", "--pids-limit", "128", "--cpus", "1",
                 "--memory", "512m", "--name", name, "--label", "oi.transfer.restore=" + name,
                 "--label", "oi.transfer.scratch=" + str(directory),
                 "-e", "POSTGRES_HOST_AUTH_METHOD=trust", image).decode().strip()
    (directory / "container-id").write_text(cid)
    (directory / "container-name").write_text(name)
    for _ in range(60):
        try:
            # 初始化期间临时 postgres 会先启动后退出；仅接受正式 PID 1 实例。
            ready = docker("exec", cid, "cat", "/proc/1/comm").strip() == b"postgres"
            if ready and sql(cid, "postgres", "postgres", "SHOW server_version_num").startswith("1600"):
                print(json.dumps({"restoreDirectory": str(directory), "network": "none"}))
                return
        except subprocess.CalledProcessError:
            pass
        time.sleep(1)
    raise RuntimeError("恢复实例未就绪，保留可检查的独立资源 " + str(directory))

def identity(directory):
    p = safe_dir(directory, RESTORE_DIR)
    cid = (p / "container-id").read_text().strip()
    name = (p / "container-name").read_text().strip()
    require(re.fullmatch("[a-f0-9]{64}", cid) and name.startswith("oi-transfer-restore-"), "恢复身份无效")
    require(inspect(cid, "{{.Id}}") == cid and inspect(cid, "{{.Name}}") == "/" + name
            and inspect(cid, "{{.HostConfig.NetworkMode}}") == "none"
            and inspect(cid, '{{index .Config.Labels "oi.transfer.restore"}}') == name
            and inspect(cid, '{{index .Config.Labels "oi.transfer.scratch"}}') == str(p), "恢复容器标签不符")
    return p, cid

def sql(container, user, db, statement, schema=None):
    start = ('SET search_path TO "' + schema + '",pg_catalog;\n') if schema else ""
    return docker("exec", "-i", container, "psql", "-XqAt", "--set=ON_ERROR_STOP=1", "-U", user,
                  "-d", db, data=(start + statement).encode()).decode().strip()

def array_query(query):
    return "SELECT COALESCE(json_agg(r), '[]'::json) FROM (" + query + ") r;"

def digest(data):
    return hashlib.sha256(data).hexdigest()

def verify(args):
    work, dst = identity(args.directory)
    require(SOURCE.fullmatch(args.source) and SCHEMA.fullmatch(args.schema), "源库或 schema 身份无效")
    trial = safe_dir(args.assets, ASSET_DIR)
    transfer = str(uuid.UUID(args.transfer))
    require(inspect(args.source, "{{.Id}}") != dst, "源和恢复库必须独立")
    read = lambda q: sql(args.source, SOURCE_USER, SOURCE_DB, "BEGIN READ ONLY;\n" + q.rstrip().rstrip(";") + ";\nCOMMIT;", args.schema)
    require(sql(dst, "postgres", "postgres", "SHOW server_version_num").startswith("1600"), "恢复实例必须为 PostgreSQL 16")
    require(read("SELECT current_schema() || '/' || current_database()") == args.schema + "/" + SOURCE_DB, "源库身份不符")
    cluster = "SELECT system_identifier FROM pg_catalog.pg_control_system()"
    require(read(cluster) != sql(dst,"postgres","postgres",cluster), "恢复目标指向同一个 PostgreSQL 集群")
    db = "audit_" + uuid.uuid4().hex[:16]
    load = lambda q: sql(dst, "postgres", db, q, args.schema)
    # 所有查询行以稳定顺序序列化，包含对象登记、pin、任务版本和关联的评测结果。
    projections = {
        "tasks": 'SELECT id,status,stage,revision,"sourceProblemId","targetProblemId","manifestHash",encode(sha256(convert_to(manifest::text,\'UTF8\')),\'hex\') AS "manifestChecksum","exportGrantId" FROM "ProblemTransfer" ORDER BY id',
        "events": 'SELECT * FROM "ProblemTransferEvent" ORDER BY id',
        "assets": 'SELECT * FROM "ProblemTransferAsset" ORDER BY id',
        "pins": """SELECT "ownerId","blobId",role FROM "BlobReference" WHERE "ownerType"='problem_transfer' ORDER BY 1,2,3""",
        "files": 'SELECT "problemId",filename,sha256,size FROM "TestdataFile" ORDER BY 1,2',
        "objects": 'SELECT id,"problemId",sha256,size,"storageKey" FROM "TestdataObject" ORDER BY id',
        "blobs": 'SELECT id,sha256,size,"storageKey" FROM "BlobObject" ORDER BY id',
        "proofs": """SELECT id,"problemId",status,"inputHash","judgeId",attempts,encode(sha256(convert_to(report::text,'UTF8')),'hex') AS "reportChecksum" FROM "ProblemSemanticVerification" ORDER BY id""",
        "submissions": 'SELECT s.id,s."problemInternalId",s.language,encode(sha256(convert_to(s.code,\'UTF8\')),\'hex\') AS "codeChecksum",r.id AS "runId",r.status,r.result,r.score,r.cases,r.subtasks,r."judgeConfigHash" FROM "Submission" s JOIN "JudgeRun" r ON r.id=s."currentJudgeRunId" ORDER BY s.id',
    }
    def projection(query):
        return {key: json.loads(query(array_query(value))) for key,value in projections.items()}
    before = projection(read)
    completed = {row["id"]:row for row in before["tasks"]}
    pending = str(uuid.UUID(args.pending_transfer)) if args.pending_transfer else None
    require(set(completed) == ({transfer,pending} if pending else {transfer}), "源 schema 不是指定的独占演练")
    task = completed[transfer]
    require(task["status"] == "COMPLETED" and task["stage"] == "FINISHED", "需等待已完成任务释放快照")
    ids = [task["sourceProblemId"], task["targetProblemId"]]
    require(all(type(n) is int and n > 0 for n in ids) and len(set(ids)) == 2, "源/目标题未创建")
    require(read('SELECT count(*) FROM "Problem"') == "2" and read('SELECT count(*) FROM "Problem" WHERE title=\'Transfer drill sum\'') == "2", "发现额外题目")
    require(read('SELECT count(*) FROM "User"') == "4", "账户范围偏离测试夹具")
    require(len(before["files"]) == 8 and len(before["objects"]) == 8 and len(before["submissions"]) == 2, "试验资产或提交不完整")
    verdicts = {str(r["result"]).casefold().replace(" ", "_") for r in before["submissions"]}
    require(verdicts in ({"accepted","wa"},{"accepted","wrong_answer"}) and
            all(str(r["problemInternalId"]) == str(ids[1]) for r in before["submissions"]), "目标评测结果缺失")
    receipts = [row for row in before["assets"] if row["transferId"] == transfer]
    require(receipts and all(row["receipt"] is not None for row in receipts), "终态收据不完整")
    require(all(row["ownerId"] == pending for row in before["pins"]), "终态仍有冻结 pin")
    if pending:
        in_flight = completed[pending]
        blobs = {row["id"]:(row["sha256"],int(row["size"])) for row in before["blobs"]}
        expected_pins = {row["logicalKey"]:(row["digest"],int(row["size"])) for row in before["assets"] if row["transferId"] == pending}
        actual_pins = {row["role"]:blobs.get(row["blobId"]) for row in before["pins"]}
        require(actual_pins==expected_pins and len(actual_pins)==len(before["pins"]), "冻结 pin 与资产清单中的 SHA-256 或长度不符")
        require(in_flight["id"] != transfer and in_flight["sourceProblemId"] == ids[0] and not in_flight["targetProblemId"] and
                in_flight["status"] == "AWAITING_APPROVAL" and before["pins"] and
                all(row["blobId"] in blobs for row in before["pins"]), "待接收任务缺少冻结对象或 pin")

    require(sum(r["problemId"] == ids[1] and r["status"] == "passed" and r["attempts"]>0 for r in before["proofs"]) >= 2, "缺少真实评测证明")
    columns = json.loads(read(array_query("SELECT table_name AS t,column_name AS c,data_type AS typ,is_nullable AS nullable FROM information_schema.columns WHERE table_schema=current_schema() ORDER BY table_name,ordinal_position")))
    definitions = {}
    for row in columns:
        require(NAME.fullmatch(row["t"]) and NAME.fullmatch(row["c"]), "源 schema 包含非标准的数据库标识符")
        definitions.setdefault(row["t"], []).append(row)
    # 外部系统密钥/令牌、原密码哈希不进入归档。数值 fencingToken 是数据库代数，不是认证凭据。
    mask = {}
    for table in TABLES & definitions.keys():
        fields = {}
        for field in definitions[table]:
            name = field["c"]
            if name == "passwordHash":
                fields[name] = "'!locked-drill-account!'"
            elif name in ("connectionId", "reservationToken", "fencingToken") and field["typ"] in ("text", "character varying", "uuid"):
                fields[name] = "NULL" if field["nullable"] == "YES" else "md5('inert-drill-attempt-' || id::text)"
            elif re.search(r"password|credential|privatekey|apikey|secret|sessiontoken|accesstoken|refreshtoken", name, re.I):
                raise RuntimeError("需要审阅敏感列 " + table + "." + name)
        if fields: mask[table] = fields
    # 任务清单、回执和程序报告也可能包含嵌套 JSON。发现凭证字段即中止，日志仅记录表名。
    encoded_credentials = (
        r'"(access[_-]?token|refresh[_-]?token|bearer|authorization|api[_-]?key|client[_-]?secret|password|'
        r'passwordHash|private[_-]?key|session[_-]?token|fencingToken|reservationToken)"[[:space:]]*:[[:space:]]*"[^"]+'
        r'|-----BEGIN ([A-Z ]+ )?PRIVATE KEY-----'
    )
    checks = []
    for table in sorted(TABLES & definitions.keys()):
        row = "to_jsonb(t)"
        for key in mask.get(table, {}):
            row += " - '" + key + "'"
        checks.append("SELECT '" + table + "' WHERE EXISTS (SELECT FROM " + '"' + table + '" t ' +
                      "WHERE replace((" + row + ")::text,chr(92),'') ~* '" + encoded_credentials + "')")
    unexpected = read(" UNION ALL ".join(checks))
    require(not unexpected, "以下表存在未清除的嵌套凭证字段：" + unexpected)
    def pg_pattern(table):
        return args.schema + '."' + table + '"'
    dataset = work / db
    dataset.mkdir(mode=0o700)
    archive = dataset / "database.pgdump"
    exclude = [arg for table in sorted(definitions) if table not in TABLES or table in mask
               for arg in ["--exclude-table-data=" + pg_pattern(table)]]
    with archive.open("xb") as output:
        docker("exec", args.source, "pg_dump", "-U", SOURCE_USER, "-d", SOURCE_DB, "--schema=" + args.schema,
               "--no-owner", "--no-acl", "--serializable-deferrable", "-Fc", *exclude, stdout=output)
    for table, fields in sorted(mask.items()):
        row_fields = definitions[table]
        selected = ','.join(fields.get(f["c"], '"'+f["c"]+'"') for f in row_fields)
        qtable = '"' + args.schema + '"."' + table + '"'
        copy = dataset / (table + ".rows")
        with copy.open("xb") as output:
            docker("exec",args.source,"psql","-Xq","-v","ON_ERROR_STOP=1","-U",SOURCE_USER,"-d",SOURCE_DB,
                   "-c","COPY (SELECT "+selected+" FROM "+qtable+") TO STDOUT (FORMAT binary)", stdout=output)
    object_keys = {(r["problemId"],r["sha256"],r["size"]) for r in before["objects"]}
    blob_files = [(p["problemId"],p["sha256"],p["size"]) for p in before["files"]]
    require(len(object_keys) == len(blob_files) and set(blob_files) == object_keys,"文件与对象登记不一致")
    entries = {}
    for item in before["files"]:
        require(item["problemId"] in ids and re.fullmatch(r"[1-9][0-9]*\.(in|out)", item["filename"]), "意外的试验文件")
        relative = Path("home",str(item["problemId"]),item["filename"])
        entries[str(relative)] = (item["sha256"],item["size"])
    for item in before["blobs"]:
        key = Path(item["storageKey"])
        require(str(key) == "global/objects/" + item["sha256"] and re.fullmatch("[a-f0-9]{64}", item["sha256"]), "Blob 路径不合法")
        entries[str(Path("data") / key)] = (item["sha256"],int(item["size"]))
    assets_backup = dataset / "assets.tar"
    extracted = dataset / "restored-assets"
    with tarfile.open(assets_backup, "x") as tar:
        for name,(expected,size) in sorted(entries.items()):
            path = trial / name
            require(path.is_file() and path.resolve() == path and size <= 16*1024*1024,"文件缺失或路径偏离夹具 "+name)
            data = path.read_bytes()
            require(digest(data)==expected and len(data)==size,"物理文件与数据库登记不一致 "+name)
            info = tarfile.TarInfo(name)
            info.mode=0o600
            info.size=len(data)
            tar.addfile(info,io.BytesIO(data))
    # 先封存数据库、脱敏行和文件归档，再完全从该备份创建一个空库。
    require(projection(read) == before, "归档期间试验数据发生变动")
    row_digest = digest(json.dumps(before,sort_keys=True).encode())
    manifest = {
        "rowProjectionSha256": row_digest,
        "schema": args.schema,
        "transfer": transfer,
        "artifacts": {item.name:digest(item.read_bytes()) for item in sorted(dataset.iterdir()) if item.is_file()},
        "maskedTableColumns": {table:[field["c"] for field in definitions[table]] for table in sorted(mask)},
    }
    manifest_file=dataset / "manifest.json"
    manifest_file.write_text(json.dumps(manifest,sort_keys=True))
    sealed=json.loads(manifest_file.read_bytes())
    for filename, sha in sealed["artifacts"].items():
        require(re.fullmatch(r"[A-Za-z0-9_.]+",filename) and digest((dataset/filename).read_bytes())==sha, "备份分片摘要不一致")
    sql(dst,"postgres","postgres",'CREATE DATABASE "' + db + '"')
    def restore(section):
        with archive.open("rb") as input_file:
            subprocess.run(["docker","exec","-i",dst,"pg_restore","--exit-on-error","--no-owner","--no-acl",
                            "--section=" + section,"-U","postgres","-d",db],stdin=input_file,check=True)
    restore("pre-data")
    restore("data")
    for table,names in sealed["maskedTableColumns"].items():
        require(NAME.fullmatch(table) and all(NAME.fullmatch(name) for name in names), "恢复字段不合法")
        names=','.join('"'+field+'"' for field in names)
        qtable='"'+args.schema+'"."'+table+'"'
        copy=dataset / (table+".rows")
        with copy.open("rb") as input_file:
            subprocess.run(["docker","exec","-i",dst,"psql","-Xq","-v","ON_ERROR_STOP=1","-U","postgres","-d",db,
                            "-c","COPY "+qtable+"("+names+") FROM STDIN (FORMAT binary)"],stdin=input_file,check=True)
    restore("post-data")
    require(load('SELECT count(*) FROM "User" WHERE "passwordHash" <> \'!locked-drill-account!\'') == "0","账户未锁定")
    require(digest(json.dumps(projection(load),sort_keys=True).encode()) == sealed["rowProjectionSha256"], "恢复数据库投影与备份不一致")
    extracted.mkdir()
    with tarfile.open(assets_backup,"r") as tar:
        require(sorted(tar.getnames())==sorted(entries),"资产归档目录不符")
        for item in tar:
            require(item.isfile() and item.name in entries,"不允许的归档成员")
            dest = extracted / item.name
            dest.parent.mkdir(parents=True,exist_ok=True)
            with dest.open("xb") as file, tar.extractfile(item) as stream: shutil.copyfileobj(stream,file)
            expected,size=entries[item.name]
            require(dest.stat().st_size == size and digest(dest.read_bytes())==expected,"恢复文件内容不一致")
    # 验证收尾的业务投影和外键；对外只输出摘要，不写程序、认证资料、试验绝对路径或行内容。
    summary={"databaseVersion":load("SHOW server_version_num"),"restoreNetwork":"none","independentCluster":True,"transfer":transfer,
             "status":task["status"],"stage":task["stage"],"registeredObjects":len(object_keys),
             "restoredFiles":len(entries),"restoredBytes":sum(size for _,size in entries.values()),
             "terminalPins":0,"pendingPins":len(before["pins"]),"pendingTransfer":pending,"assetReceipts":len(receipts),
             "verificationRecords":len(before["proofs"]),"submissions":[{key:r[key] for key in ("id","runId","result","score")} for r in before["submissions"]],
             "bundleManifestSha256":digest(manifest_file.read_bytes()),
             "databaseArchiveSha256":digest(archive.read_bytes()),
             "assetArchiveSha256":digest(assets_backup.read_bytes()),
             "rowProjectionSha256":digest(json.dumps(before,sort_keys=True).encode())}
    print(json.dumps(summary,sort_keys=True))

if __name__ == "__main__":
    os.umask(0o077)
    parser=argparse.ArgumentParser(description=__doc__)
    sub=parser.add_subparsers(dest="action",required=True)
    for name in ("prepare","verify","cleanup"):
        options=sub.add_parser(name)
        if name!="cleanup": options.add_argument("--source",required=True)
        if name!="prepare": options.add_argument("--directory",required=True)
        if name=="verify":
            options.add_argument("--pending-transfer", help="同一轮演练额外保留的待接收任务 UUID")
            for key in ("schema","assets","transfer"): options.add_argument("--"+key,required=True)
    args=parser.parse_args()
    if args.action=="prepare": prepare(args.source)
    elif args.action=="verify": verify(args)
    else:
        directory,cid=identity(args.directory)
        docker("rm","--force","--volumes",cid)
        shutil.rmtree(directory)
