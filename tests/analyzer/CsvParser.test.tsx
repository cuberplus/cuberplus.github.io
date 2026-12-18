import { describe, expect, test } from '@jest/globals';
import { parseCsv, computeStepSegments, aufMovesForFace, effectiveCrossExecutionSec } from '../../smartcubeanalyzer/src/Data/CsvParser';
import { MethodName, Solve, StepName } from '../../smartcubeanalyzer/src/Models/Types';
import { markMistakes } from '../../smartcubeanalyzer/src/Analysis/MistakeAnalysis';

const cubeastSample = `id,date,dnf,time,solving_method,device_name,device_model,device_color_scheme,user,one_turn_away_two_second_penalty,inspection_two_second_penalty,inspection_time,timer_time,missing_turn,solution,timer,description,session_name,session_ruleset,scramble,scramble_provider,ruleset,share_views,share_likes,share_comments,analysis_version,solution_rotation,pickup_time,putdown_time,solving_time,slice_turns,face_turns,quarter_turns,turns_per_second,total_recognition_time,total_execution_time,turns_after_solution,steps_skipped,step_0_name,step_0_moves,step_0_recorded_moves,step_0_skipped,step_0_has_turns,step_0_time,step_0_recognition_time,step_0_execution_time,step_0_cumulative_time,step_0_slice_turns,step_0_face_turns,step_0_quarter_turns,step_0_turns_per_second,step_1_name,step_1_moves,step_1_recorded_moves,step_1_skipped,step_1_has_turns,step_1_time,step_1_recognition_time,step_1_execution_time,step_1_cumulative_time,step_1_slice_turns,step_1_face_turns,step_1_quarter_turns,step_1_turns_per_second,step_2_name,step_2_moves,step_2_recorded_moves,step_2_skipped,step_2_has_turns,step_2_time,step_2_recognition_time,step_2_execution_time,step_2_cumulative_time,step_2_slice_turns,step_2_face_turns,step_2_quarter_turns,step_2_turns_per_second,step_3_name,step_3_moves,step_3_recorded_moves,step_3_skipped,step_3_has_turns,step_3_time,step_3_recognition_time,step_3_execution_time,step_3_cumulative_time,step_3_slice_turns,step_3_face_turns,step_3_quarter_turns,step_3_turns_per_second,step_4_name,step_4_moves,step_4_recorded_moves,step_4_skipped,step_4_has_turns,step_4_time,step_4_recognition_time,step_4_execution_time,step_4_cumulative_time,step_4_slice_turns,step_4_face_turns,step_4_quarter_turns,step_4_turns_per_second,step_5_name,step_5_moves,step_5_recorded_moves,step_5_skipped,step_5_has_turns,step_5_time,step_5_recognition_time,step_5_execution_time,step_5_cumulative_time,step_5_slice_turns,step_5_face_turns,step_5_quarter_turns,step_5_turns_per_second,step_6_name,step_6_moves,step_6_recorded_moves,step_6_skipped,step_6_has_turns,step_6_time,step_6_recognition_time,step_6_execution_time,step_6_cumulative_time,step_6_slice_turns,step_6_face_turns,step_6_quarter_turns,step_6_turns_per_second,step_7_name,step_7_moves,step_7_recorded_moves,step_7_skipped,step_7_has_turns,step_7_time,step_7_recognition_time,step_7_execution_time,step_7_cumulative_time,step_7_slice_turns,step_7_face_turns,step_7_quarter_turns,step_7_turns_per_second,step_8_name,step_8_moves,step_8_recorded_moves,step_8_skipped,step_8_has_turns,step_8_time,step_8_recognition_time,step_8_execution_time,step_8_cumulative_time,step_8_slice_turns,step_8_face_turns,step_8_quarter_turns,step_8_turns_per_second,step_0_case,step_1_case,step_2_case,step_3_case,step_4_case,step_5_case,step_6_case,step_7_case,step_8_case
7d11ba20-55d3-489f-a075-6298f216367d,2026-01-05 15:09:52 UTC,false,25755,CFOP,12uiFp-pof,Gan 12 UI FreePlay,Gan 356i,Pau,false,false,23424,25755,,U'[0] B[172] R[529] B[953] L[1730] F[2214] D'[2461] L[2795] D'[3226] U'[5452] U[5831] R'[6309] U[6432] R[6560] U'[6825] F[7047] U[7234] F'[7404] U'[9527] U'[9633] R[10188] U'[10348] R'[10465] R'[10681] U[10838] R[10968] L[12441] U[12631] L'[12718] B'[14048] U[14147] U[14239] B[14500] U'[14834] U'[14919] B'[15029] U[15156] B[15280] U'[17033] R[17319] U[17498] R'[17600] U'[17739] R[17811] U[17950] R'[18054] R'[19873] F[20055] R[20302] R'[20584] R[20649] U[20749] R'[20926] F'[21160] R[21327] F[21619] U'[21920] F'[22098] U[22721] R'[23365] R'[23518] F[23664] R[23767] U[23907] R[24018] U'[24150] R'[24271] F'[24473] R[24666] U'[24830] U'[24917] R'[25013] U[25226] U[25320] R[25755],,,PAU-2026-01,custom_rules,D2 B' U D2 B D F' D' R L U2 L2 D' R2 U2 B2 U' B2 U B2 U2 L2,random_state,custom_rules,,,,8,UF,0,0,25755,68,68,75,2.64,12618,13137,"",0,Cross,U' B R B L F D' L D',U'[0] B[172] R[529] B[953] L[1730] F[2214] D'[2461] L[2795] D'[3226],false,true,3226,0,3226,3226,9,9,9,2.79,F2L Slot 1,U' U R' U R U' F U F',U'[5452] U[5831] R'[6309] U[6432] R[6560] U'[6825] F[7047] U[7234] F'[7404],false,true,4178,3083,1095,7404,9,9,9,8.22,F2L Slot 2,U2' R U' R2' U R,U2'[9633] R[10188] U'[10348] R2'[10681] U[10838] R[10968],false,true,3564,2784,780,10968,6,6,8,7.69,F2L Slot 3,L U L' B' U2 B U2' B' U B,L[12441] U[12631] L'[12718] B'[14048] U2[14239] B[14500] U2'[14919] B'[15029] U[15156] B[15280],false,true,4312,1473,2839,15280,10,10,12,3.52,F2L Slot 4,U' R U R' U' R U R',U'[17033] R[17319] U[17498] R'[17600] U'[17739] R[17811] U[17950] R'[18054],false,true,2774,2039,735,18054,8,8,8,10.88,OLL,R' F R R' R U R' F' R F U' F',R'[19873] F[20055] R[20302] R'[20584] R[20649] U[20749] R'[20926] F'[21160] R[21327] F[21619] U'[21920] F'[22098],false,true,4044,1819,2225,22098,12,12,12,5.39,PLL,U R2' F R U R U' R' F' R U2' R' U2 R,U[22721] R2'[23518] F[23664] R[23767] U[23907] R[24018] U'[24150] R'[24271] F'[24473] R[24666] U2'[24917] R'[25013] U2[25320] R[25755],false,true,3657,1420,2237,25755,14,14,17,6.26,,,,,,,,,,,,,,,,,,,,,,,,,,,,113,BL->FR 91,"[FL,BR]->FR 30",27,14,Rb,,`

const acubemySample = `solve_id,date,total_time,scramble,solution,turns,tps,move_times,analysis_type,device_name,session_name,raw_solution,raw_timestamps,gyro_data,cross_face,cross_moves,cross_time,cross_execution_time,f2l_pair1_moves,f2l_pair1_time,f2l_pair1_recognition_time,f2l_pair1_execution_time,f2l_pair2_moves,f2l_pair2_time,f2l_pair2_recognition_time,f2l_pair2_execution_time,f2l_pair3_moves,f2l_pair3_time,f2l_pair3_recognition_time,f2l_pair3_execution_time,f2l_pair4_moves,f2l_pair4_time,f2l_pair4_recognition_time,f2l_pair4_execution_time,oll_case_id,oll_moves,oll_time,oll_recognition_time,oll_execution_time,pll_case_name,pll_moves,pll_time,pll_recognition_time,pll_execution_time
139047,2026-01-08T10:32:50.222Z,27167,B2 L2 U L2 U' F2 R2 D2 L2 U R2 L' B2 R' F' L F U R' D B R2 U2,x2 D B' D2' R' L2 D2' x' x U L U L' U F U F' U' R U' R' f R f' U R R' U R' F R F' U2 R U R' y' U' U2' L' U' F' F U L L' U' L U F U F' R U R' U' R' F R F' x' x U' R U' R' U' R U R D R' U' R D' R' U2 R' U2',79,2.9079397798800013,"0 0 644 1336 1902 2308 2864 4409 5295 5387 5624 5819 5879 6421 6723 6989 7187 8791 8968 9192 9464 10187 10229 10502 11323 11474 11804 12118 12344 12451 12599 12748 13082 13326 13518 13632 15314 17578 18449 18614 18884 19064 19332 19771 20058 20415 20668 20797 20954 21238 21421 21570 22620 22798 22876 22992 23119 23176 23309 23415 24014 24331 24372 24797 25002 25078 25241 25376 25560 25606 25786 25965 26111 26233 26368 26567 26808 26909 27167",CFOP,GAN12ui--B3C,PAU-2026-01,,,,U,"x2 D B' D2' R' L2 D2'",2864,2864,"x' x U L U L' U F U F'",4323,1545,2778,"U' R U' R' f R f'",3191,1480,1711,"U R R' U R' F R F' U2 R U R' y'",3254,-737,3991,"U' U2' L' U' F' F U L L' U' L U F U F'",7938,3946,3992,32,"R U R' U' R' F R F'",1845,1050,795,Ra,"x' x U' R U' R' U' R U R D R' U' R D' R' U2 R' U2'",3752,599,3153`;

describe('CsvParser', () => {
    test('imports adjustment-only steps as skips before any analyzer filters run', () => {
        const names = ['Cross', 'F2L Slot 1', 'F2L Slot 2', 'F2L Slot 3', 'F2L Slot 4', 'OLL', 'PLL'];
        const header = ['id,date,time,solving_method', ...names.map((_, index) =>
            `step_${index}_name,step_${index}_moves,step_${index}_time,step_${index}_execution_time`)].join(',');
        const csv = (last: string) => `${header}\nimport,2026-01-05,12000,CFOP,${names.map((name, index) => `${name},${index === 6 ? last : 'R'},1000,1000`).join(',')}`;
        expect(parseCsv(csv("R U R'"), ',')[0].isFullStep).toBe(true);
        expect(parseCsv(csv("U U'"), ',')[0].isFullStep).toBe(false);
    });
    test.each([
        'id,date,time,solving_method,step_0_name,step_0_recorded_moves\ngaps,2026-01-05,12000,CFOP,Cross,R[0] F[100] L[200] B[2200] R[2300]',
        'solve_id,date,total_time,analysis_type,cross_moves,solution,move_times\ngaps,2026-01-05,12000,CFOP,R F L B R,R F L B R,0 100 200 2200 2300',
    ])('retains actual eligible gaps for personalized analysis without applying a fixed cutoff: %#', csv => {
        expect(parseCsv(csv, ',')[0].steps[0].turnGaps).toEqual([2, .1]);
    });
    test('raw gaps exclude setup, the first three core turns, and final AUF', () => {
        const [solve] = parseCsv('id,date,time,solving_method,step_0_name,step_0_recorded_moves\ngaps,2026-01-05,12000,CFOP,PLL,U[0] R[3000] F[3100] L[3200] B[4700] U[7700]', ',');
        expect(solve.steps[0].turnGaps).toEqual([1.5]);
    });
    test.each([['U', 'White'], ['R', 'Red'], ['F', 'Green'], ['D', 'Yellow'], ['L', 'Orange'], ['B', 'Blue']])('maps Acubemy cross %s to %s', (face, color) => {
        expect(parseCsv(`solve_id,date,total_time,cross_face\ncolor,2026-01-01,10000,${face}`, ',')[0].crossColor).toBe(color);
    });
    test.each([['0', '1'], ['32', '33'], ['56', '57'], ['-1', 'Solved'], ['', '']])('converts Acubemy OLL index %s to %s', (source, expected) => {
        expect(parseCsv(`solve_id,date,total_time,oll_case_id\ncase,2026-01-01,10000,${source}`, ',')[0].steps[5].case).toBe(expected);
    });
    test('Acubemy quoted sessions, multiline gyro data and half-turn rotations do not shift analysis fields', () => {
        const csv = 'solve_id,date,total_time,session_name,gyro_data,cross_face,solution,move_times,cross_moves,oll_case_id,pll_case_name\r\n'
            + 'quoted,2026-01-01,10000,"Practice, ""summer""","[1,2,\r\n3]",D,x2\' R U y2\',0 100 200 300,R U,0,Ua\r\n'
            + 'next,2026-01-02,12000,Default,,U,R,0,R,-1,Unknown\r\n';
        const solves = parseCsv(csv, ',', true);
        expect(solves).toHaveLength(2);
        expect(solves[0]).toMatchObject({ session: 'Practice, "summer"', crossColor: 'Yellow', inspectionTime: null, turns: 2 });
        expect(solves[0].steps[0].moves).toBe('R U');
        expect(solves[0].steps[5].case).toBe('1');
        expect(solves[0].steps[6].case).toBe('Ua');
        expect(solves[1].steps[6].case).toBe('Solved');
        expect(solves[0].recording!.solution).toBe("x2' R U y2'");
    });
    test.each(['', '   ', ' CFOP '])('normalizes missing or padded Cubeast solving methods: %j', method => {
        const [solve] = parseCsv(`id,date,time,solving_method\nimport,2026-01-05 00:00:00 UTC,12000,${method}`, ',');
        expect(solve.method).toBe(MethodName.CFOP);
        expect(solve.time).toBe(12);
    });
    test.each([
        "id,date,dnf,time,solving_method,step_0_name,step_0_moves,step_0_recorded_moves,step_0_time,step_0_slice_turns\nsplit,2026-01-05 15:09:52 UTC,false,5000,CFOP,Cross,R R U U' F',R[0] R[100] U[200] U'[300] F'[1000],1000,5",
        "solve_id,date,total_time,analysis_type,turns,cross_moves,cross_time,cross_execution_time,solution,move_times\nsplit,2026-01-05T15:09:52Z,5000,CFOP,5,R R U U' F',1000,1000,R R U U' F',0 100 200 300 1000",
    ])('consolidates split turns on import without removing genuine undos or altering step timings: %#', csv => {
        const [solve] = parseCsv(csv, ',');
        expect(solve.steps[0].moves).toBe("R2 U U' F'");
        expect(solve.steps[0].turns).toBe(5);
        expect(solve.steps[0].time).toBe(1);
        expect(solve.steps[0].executionTime).toBe(1);
        expect(solve.turns).toBe(5);
        expect(solve.time).toBe(5);
        markMistakes([solve], 5);
        expect(solve.mistakes?.map(item => item.kind)).toEqual(['singleUndo']);
    });
    test.each([
        "quarter_turns,slice_turns,step_0_quarter_turns,step_0_slice_turns\n3,1,3,1",
        "slice_turns,quarter_turns,step_0_slice_turns,step_0_quarter_turns\n1,3,1,3",
    ])('prefers raw quarter-turn columns over reduced counts regardless of column order: %#', columns => {
        const [header, values] = columns.split('\n');
        const [solve] = parseCsv(`id,date,time,solving_method,step_0_name,step_0_moves,step_0_time,${header}\nraw,2026-01-05,5000,CFOP,Cross,R',1000,${values}`, ',');
        expect(solve.turns).toBe(3);
        expect(solve.tps).toBe(.6);
        expect(solve.steps[0].turns).toBe(3);
        expect(solve.steps[0].tps).toBe(3);
    });

    test('infers first-pair colors from fixed-frame Cubeast recordings and preserves explicit Timer metadata', () => {
        const scramble = "R U R' U' R' F R2 U' R' U' R U R' F' R U R' U R U2 R' R U R' F U F' L U L' B U B' D";
        const solution = scramble.split(' ').reverse().map(move => move.includes('2') ? move : move.endsWith("'") ? move[0] : `${move}'`)
            .map((move, i) => `${move}[${i * 100}]`).join(' ');
        const header = 'id,date,time,solving_method,solution_rotation,scramble,solution';
        const row = `pair,2026-01-05 15:09:52 UTC,20000,CFOP,UF,${scramble},${solution}`;
        expect(parseCsv(`${header}\n${row}`, ',')[0].firstF2LPair).toBe('Red/Blue');
        expect(parseCsv(`${header},first_f2l_pair\n${row},Green/Orange`, ',')[0].firstF2LPair).toBe('Green/Orange');
        expect(parseCsv(`${header},first_f2l_pair\n${row},`, ',')[0].firstF2LPair).toBe('');
        expect(parseCsv(`${header}\n${row.replace('CFOP,UF', 'CFOP,')}`, ',')[0].firstF2LPair).toBeUndefined();
        const acubemy = `solve_id,date,total_time,analysis_type,cross_face,scramble,solution\npair,2026-01-05,20000,CFOP,D,${scramble},${solution.replace(/\[[^\]]*\]/g, '')}`;
        expect(parseCsv(acubemy, ',')[0].firstF2LPair).toBe('Red/Blue');
        const fixedFrame = solution.replace(/\[[^\]]*\]/g, '');
        const withRaw = `solve_id,date,total_time,analysis_type,cross_face,scramble,solution,raw_solution\npair,2026-01-05,20000,CFOP,D,${scramble},f,${fixedFrame}`;
        expect(parseCsv(withRaw, ',')[0].firstF2LPair).toBe('Red/Blue');
    });

    test('a Timer attempt with no recorded inspection does not become a zero-second inspection', () => {
        const [solve] = parseCsv('id,date,dnf,time,solving_method,inspection_time\na,2026-01-05 15:09:52 UTC,false,10000,CFOP,', ',');
        expect(solve.inspectionTime).toBeNull();
    });

    test.each(['Practice, "Summer"', 'First line\r\nSecond "line"', 'Practice [unfinished', 'Practice ] today'])('preserves Timer metadata in session %s', session => {
        const csv = `id,date,dnf,time,solving_method,session_name,step_0_case,inspection_time\r\n"id""1",2026-01-05 15:09:52 UTC,false,10000,CFOP,"${session.replace(/"/g, '""')}","[FL,BR]->FR 30",1234\r\nb,2026-01-05 15:09:53 UTC,false,12000,CFOP,Default,,2000\r\n`;
        const solves = parseCsv(csv, ',');
        expect(solves).toHaveLength(2);
        expect(solves[0]).toMatchObject({ id: 'id"1', session, time: 10, inspectionTime: 1.234 });
        expect(solves[0].steps[0].case).toBe('[FL,BR]->FR 30');
        expect(solves[1]).toMatchObject({ id: 'b', session: 'Default', time: 12, inspectionTime: 2 });
    });

    test('an unquoted unmatched bracket in a session is not mistaken for a step case', () => {
        const [solve] = parseCsv('id,date,dnf,time,solving_method,session_name,inspection_time\na,2026-01-05 15:09:52 UTC,false,10000,CFOP,Practice [unfinished,1234', ',');
        expect(solve).toMatchObject({ session: 'Practice [unfinished', inspectionTime: 1.234 });
    });

    test('preserves DNF rows even when their time is empty', () => {
        const [solve] = parseCsv('id,date,dnf,time,solving_method\nfailed,2026-01-05 15:09:52,TRUE,,CFOP', ',');
        expect(solve.dnf).toBe(true);
        expect(solve.isCorrupt).toBe(false);
    });

    test.each(['one_turn_away_two_second_penalty', 'inspection_two_second_penalty', 'manual_two_second_penalty'])('includes %s once in in-hand solve time', penalty => {
        const solves = parseCsv(`id,date,dnf,time,solving_method,solving_time,${penalty}\na,2026-01-05 15:09:52,false,22000,CFOP,20000,true\nb,2026-01-05 15:09:53,false,22000,CFOP,,true\nc,2026-01-05 15:09:54,false,20000,CFOP,20000,false`, ',');
        expect(solves.map(s => s.time)).toEqual([22, 22, 20]);
    });

    test('stacked Timer penalties are added exactly once without double-counting the exported total', () => {
        const [solve] = parseCsv('id,date,dnf,time,solving_method,solving_time,one_turn_away_two_second_penalty,inspection_two_second_penalty,manual_two_second_penalty\nstacked,2026-01-05 15:09:52,false,26000,CFOP,20000,true,true,true', ',');
        expect(solve.time).toBe(26);
    });

    test('parses Cubeast CSV into solves', () => {
        const solves: Solve[] = parseCsv(cubeastSample, ',');
        expect(solves.length).toBe(1);
        const solve = solves[0];
        expect(solve.source).toBe('cubeast');
        expect(solve.rawSource).toBe('cubeast');
        expect(solve.rawSourceId).toBe('7d11ba20-55d3-489f-a075-6298f216367d');
        expect(solve.session).toBe('PAU-2026-01');
        expect(solve.crossColor).toBe('Yellow'); // UF solution rotation maps to Yellow cross
        // Cubeast export provides solving_time in ms; Solve.time should prefer that.
        expect(solve.time).toBeCloseTo(25.755, 3); // 25755 ms -> 25.755 s
    });

    test('Cubeast Solve.time falls back to time - pickup_time - putdown_time when solving_time is missing', () => {
        const header = `id,date,dnf,time,solving_method,solution_rotation,pickup_time,putdown_time,solving_time`;
        // time=20000, pickup_time=500, putdown_time=1500, solving_time empty -> expected (20000-500-1500)=18000 ms => 18s
        const row = `cubeast-row,2026-01-05 15:09:52,false,20000,CFOP,UF,500,1500,`;
        const csv = `${header}\n${row}\n`;
        const solves: Solve[] = parseCsv(csv, ',');
        expect(solves.length).toBe(1);
        const solve = solves[0];
        expect(solve.source).toBe('cubeast');
        expect(solve.time).toBeCloseTo(18.0, 3);
    });

    test('Cubeast AUF adjustment moves leading AUF time from recognition to execution', () => {
        const solves: Solve[] = parseCsv(cubeastSample, ',');
        expect(solves.length).toBe(1);
        const solve = solves[0];
        // F2L Slot 1 has leading U'[5452] U[5831] R'[6309] -> preAUF = 6309 - 5452 = 857 ms
        const step1 = solve.steps[1];
        expect(step1.name).toBe('F2L Slot 1');
        expect(step1.preAufTime).toBeCloseTo(0.857, 3);
        expect(step1.recognitionTime).toBeCloseTo(3.083 - 0.857, 3); // was 3083 ms
        expect(step1.executionTime).toBeCloseTo(1.095 + 0.857, 3);   // was 1095 ms
        // Solve totals are recomputed from adjusted steps
        const sumRec = solve.steps.reduce((s, st) => s + st.recognitionTime, 0);
        const sumExec = solve.steps.reduce((s, st) => s + st.executionTime, 0);
        expect(solve.recognitionTime).toBeCloseTo(sumRec, 3);
        expect(solve.executionTime).toBeCloseTo(sumExec, 3);
    });

    test('Cubeast AUF adjustment is not applied to Cross step', () => {
        const solves: Solve[] = parseCsv(cubeastSample, ',');
        expect(solves.length).toBe(1);
        const solve = solves[0];

        const cross = solve.steps[0];
        expect(cross.name).toBe('Cross');
        // Raw Cubeast cross timing from CSV: time 3226 ms, recognition 0 ms, execution 3226 ms.
        expect(cross.time).toBeCloseTo(3.226, 3);
        expect(cross.recognitionTime).toBeCloseTo(0, 3);
        expect(cross.executionTime).toBeCloseTo(3.226, 3);

        // Sanity check: AUF adjustment is still applied to later steps like F2L Slot 1.
        const f2l1 = solve.steps[1];
        expect(f2l1.name).toBe('F2L Slot 1');
        expect(f2l1.recognitionTime).toBeLessThan(3.083);
        expect(f2l1.executionTime).toBeGreaterThan(1.095);
    });

    test('Cubeast steps with no leading AUF are unchanged', () => {
        const solves: Solve[] = parseCsv(cubeastSample, ',');
        const solve = solves[0];
        // Step 5 OLL: R'[19873] F[20055]... - no leading AUF, so recognition/execution unchanged
        const oll = solve.steps[5];
        expect(oll.name).toBe('OLL');
        // OLL raw: recognition 1819 ms, execution 2225 ms. No leading AUF -> no change
        expect(oll.recognitionTime).toBeCloseTo(1.819, 3);
        expect(oll.executionTime).toBeCloseTo(2.225, 3);
    });

    test('parses Acubemy CSV into solves', () => {
        const solves: Solve[] = parseCsv(acubemySample, ',');
        expect(solves.length).toBe(1);
        const solve = solves[0];
        expect(solve.source).toBe('acubemy');
        expect(solve.rawSource).toBe('acubemy');
        expect(solve.rawSourceId).toBe('139047');
        expect(solve.session).toBe('PAU-2026-01');
        expect(solve.turns).toBe(80);
        expect(solve.tps).toBeCloseTo(80 / (27167 / 1000), 3);
        expect(solve.crossColor).toBe('White');
        expect(solve.steps[5].case).toBe('33');
        expect(solve.inspectionTime).toBeNull();
        expect(solve.steps[0].name).toBe('Cross');
        expect(solve.steps[1].name).toBe('F2L Slot 1');
        expect(solve.steps[5].name).toBe('OLL');
        expect(solve.steps[6].name).toBe('PLL');

        // Total solve recognition time for Acubemy should match the sum of
        // the provided step-level recognition times (cross recognition is 0).
        const stepRecognitionSum = solve.steps
            .slice(1, 7) // F2L1-4, OLL, PLL
            .reduce((acc, step) => acc + step.recognitionTime, 0);
        expect(solve.recognitionTime).toBeCloseTo(stepRecognitionSum, 3);
    });

    test('Acubemy analysis_type Roux sets method and initializes Roux steps (empty)', () => {
        const csv = `solve_id,date,total_time,analysis_type,cross_face
1,2026-01-08T10:32:50.222Z,10000,Roux,U`;
        const solves: Solve[] = parseCsv(csv, ',');
        expect(solves.length).toBe(1);
        const solve = solves[0];
        expect(solve.source).toBe('acubemy');
        expect(solve.method).toBe(MethodName.Roux);
        expect(solve.steps[0].name).toBe(StepName.LEFTBLOCK);
        expect(solve.steps[1].name).toBe(StepName.RIGHTBLOCK);
        expect(solve.steps[2].name).toBe(StepName.CMLL);
        expect(solve.steps[3].name).toBe(StepName.LSE);
        expect(solve.steps[0].time).toBe(0);
        expect(solve.steps[1].turns).toBe(0);
    });

    test('Acubemy analysis_type ZZ sets method and initializes ZZ steps (empty)', () => {
        const csv = `solve_id,date,total_time,analysis_type,cross_face
1,2026-01-08T10:32:50.222Z,10000,ZZ,U`;
        const solves: Solve[] = parseCsv(csv, ',');
        expect(solves.length).toBe(1);
        const solve = solves[0];
        expect(solve.source).toBe('acubemy');
        expect(solve.method).toBe(MethodName.ZZ);
        expect(solve.steps[0].name).toBe(StepName.EOLINE);
        expect(solve.steps[1].name).toBe(StepName.F2L);
        expect(solve.steps[2].name).toBe(StepName.ZBLL);
        expect(solve.steps[0].time).toBe(0);
        expect(solve.steps[1].turns).toBe(0);
    });

    test('Acubemy move counting ignores rotations', () => {
        const csv = `solve_id,date,total_time,scramble,solution,turns,tps,move_times,analysis_type,device_name,session_name,raw_solution,raw_timestamps,gyro_data,cross_face,cross_moves,cross_time,cross_execution_time,f2l_pair1_moves,f2l_pair1_time,f2l_pair1_recognition_time,f2l_pair1_execution_time,f2l_pair2_moves,f2l_pair2_time,f2l_pair2_recognition_time,f2l_pair2_execution_time,f2l_pair3_moves,f2l_pair3_time,f2l_pair3_recognition_time,f2l_pair3_execution_time,f2l_pair4_moves,f2l_pair4_time,f2l_pair4_recognition_time,f2l_pair4_execution_time,oll_case_id,oll_moves,oll_time,oll_recognition_time,oll_execution_time,pll_case_name,pll_moves,pll_time,pll_recognition_time,pll_execution_time
1,2026-01-08T10:32:50.222Z,10000,,x y R U R' x2 y2 z U2 L',0,0,,CFOP,DEV,TEST,,,,U,x y R U R' x2 y2,2000,2000,,,,,,,,,,,,,,,,,0,z U2 L',3000,3000,,,,x' R F R',5000,5000`;

        const solves: Solve[] = parseCsv(csv, ',');
        expect(solves.length).toBe(1);
        const solve = solves[0];

        // solution: x y R U R' x2 y2 z U2 L'
        // U2 contributes two raw quarter turns; rotations contribute none.
        expect(solve.turns).toBe(6);
        expect(solve.tps).toBeCloseTo(6 / 10, 5);

        // cross_moves: x y R U R' x2 y2  -> 3 non-rotation tokens (R, U, R')
        expect(solve.steps[0].turns).toBe(3);

        expect(solve.steps[5].turns).toBe(3);
    });

    test('Acubemy recomputes step recognition/execution using rotations between steps as recognition for next step', () => {
        const csv = `solve_id,date,total_time,scramble,solution,turns,tps,move_times,analysis_type,device_name,session_name,raw_solution,raw_timestamps,gyro_data,cross_face,cross_moves,cross_time,cross_execution_time,f2l_pair1_moves,f2l_pair1_time,f2l_pair1_recognition_time,f2l_pair1_execution_time,f2l_pair2_moves,f2l_pair2_time,f2l_pair2_recognition_time,f2l_pair2_execution_time,f2l_pair3_moves,f2l_pair3_time,f2l_pair3_recognition_time,f2l_pair3_execution_time,f2l_pair4_moves,f2l_pair4_time,f2l_pair4_recognition_time,f2l_pair4_execution_time,oll_case_id,oll_moves,oll_time,oll_recognition_time,oll_execution_time,pll_case_name,pll_moves,pll_time,pll_recognition_time,pll_execution_time
1,2026-01-08T10:32:50.222Z,8000,,x R U y U' L',0,0,"0 1000 2000 3000 4000 5000",CFOP,DEV,TEST,,,,U,x R U,3000,3000,y U' L',5000,2000,3000,,,,,,,,,,,,,0,,,0,0,,,0,0`;

        const solves: Solve[] = parseCsv(csv, ',');
        const solve = solves[0];

        const cross = solve.steps[0];
        const f2l1 = solve.steps[1];

        // Global timeline:
        // 0ms:  x   (rotation)
        // 1000: R   (cross first non-rotation)
        // 2000: U   (cross last non-rotation)
        // 3000: y   (rotation between steps)
        // 4000: U'  (F2L1 first non-rotation)
        // 5000: L'  (F2L1 last non-rotation)

        // Cross: no recognition (happens at solve start); execution is full step 1000 -> 2000 = 1.0s.
        expect(cross.recognitionTime).toBeCloseTo(0, 5);
        expect(cross.executionTime).toBeCloseTo(1.0, 5);

        // F2L1: recognition from previous step's last non-rotation (2000) to first non-rotation (4000),
        // so it includes the intermediate rotation y at 3000.
        expect(f2l1.recognitionTime).toBeCloseTo(2.0, 5);
        expect(f2l1.executionTime).toBeCloseTo(1.0, 5);

        // Totals are consistent with per-step sums.
        const sumRec = solve.steps.reduce((s, st) => s + st.recognitionTime, 0);
        const sumExec = solve.steps.reduce((s, st) => s + st.executionTime, 0);
        expect(solve.recognitionTime).toBeCloseTo(sumRec, 5);
        expect(solve.executionTime).toBeCloseTo(sumExec, 5);
    });

    test('Acubemy OLL/PLL skips are treated as Solved cases', () => {
        const csv = `solve_id,date,total_time,analysis_type,device_name,session_name,cross_face,oll_case_id,pll_case_name
1,2026-01-08T10:32:50.222Z,10000,CFOP,DEV,TEST,U,-1,Unknown`;

        const solves: Solve[] = parseCsv(csv, ',');
        expect(solves.length).toBe(1);
        const solve = solves[0];

        expect(solve.steps[5].name).toBe('OLL');
        expect(solve.steps[6].name).toBe('PLL');

        // OLL skip: Acubemy encodes oll_case_id as -1; treat as "Solved"
        expect(solve.steps[5].case).toBe('Solved');

        // PLL skip: Acubemy encodes pll_case_name as "Unknown"; treat as "Solved"
        expect(solve.steps[6].case).toBe('Solved');
    });

    test('Cubeast 4-segment timing: Cross has no recognition/preAuf/postAuf', () => {
        const solves: Solve[] = parseCsv(cubeastSample, ',');
        const cross = solves[0].steps[0];
        expect(cross.name).toBe('Cross');
        expect(cross.recognitionTime).toBeCloseTo(0, 3);
        expect(cross.preAufTime).toBeCloseTo(0, 3);
        expect(cross.postAufTime).toBeCloseTo(0, 3);
        expect(cross.executionTime).toBeCloseTo(3.226, 3);
    });

    test('Cubeast Cross single recorded move uses CSV execution when timestamp span is zero', () => {
        const [hdr, row] = cubeastSample.trim().split('\n');
        const oneMoveCrossRow = row.replace(
            `Cross,U' B R B L F D' L D',U'[0] B[172] R[529] B[953] L[1730] F[2214] D'[2461] L[2795] D'[3226],false,true,3226,0,3226,3226,9,9,9,2.79`,
            `Cross,R,R[5000],false,true,2000,0,2000,2000,1,1,1,0.5`
        );
        const csv = `${hdr}\n${oneMoveCrossRow}`;
        const solves: Solve[] = parseCsv(csv, ',');
        const cross = solves[0].steps[0];
        expect(cross.name).toBe('Cross');
        expect(cross.recognitionTime).toBeCloseTo(0, 3);
        expect(cross.executionTime).toBeCloseTo(2.0, 3);
        expect(cross.time).toBeCloseTo(2.0, 3);
    });

    test('Cubeast Cross single move uses step_0_cumulative_time when execution_time is zero', () => {
        const [hdr, row] = cubeastSample.trim().split('\n');
        const oneMoveCrossRow = row.replace(
            `Cross,U' B R B L F D' L D',U'[0] B[172] R[529] B[953] L[1730] F[2214] D'[2461] L[2795] D'[3226],false,true,3226,0,3226,3226,9,9,9,2.79`,
            `Cross,R,R[5000],false,true,2500,0,0,2500,1,1,1,0.4`
        );
        const csv = `${hdr}\n${oneMoveCrossRow}`;
        const solves: Solve[] = parseCsv(csv, ',');
        const cross = solves[0].steps[0];
        expect(cross.name).toBe('Cross');
        expect(cross.recognitionTime).toBeCloseTo(0, 3);
        expect(cross.executionTime).toBeCloseTo(2.5, 3);
        expect(cross.time).toBeCloseTo(2.5, 3);
    });

    test('Acubemy Cross single move uses cross_execution_time when timestamp span is zero', () => {
        const csv = `solve_id,date,total_time,scramble,solution,turns,tps,move_times,analysis_type,cross_face,cross_moves,cross_time,cross_execution_time,f2l_pair1_moves,f2l_pair1_time,f2l_pair1_recognition_time,f2l_pair1_execution_time,f2l_pair2_moves,f2l_pair2_time,f2l_pair2_recognition_time,f2l_pair2_execution_time,f2l_pair3_moves,f2l_pair3_time,f2l_pair3_recognition_time,f2l_pair3_execution_time,f2l_pair4_moves,f2l_pair4_time,f2l_pair4_recognition_time,f2l_pair4_execution_time,oll_case_id,oll_moves,oll_time,oll_recognition_time,oll_execution_time,pll_case_name,pll_moves,pll_time,pll_recognition_time,pll_execution_time
1,2026-01-08T10:32:50.222Z,10000,,R,1,1,5000,CFOP,U,R,3500,3500,,,,,,,,,,,,,,,,,,,,,0,,,0,0,,,0,0`;
        const solves: Solve[] = parseCsv(csv, ',');
        const cross = solves[0].steps[0];
        expect(cross.name).toBe('Cross');
        expect(cross.recognitionTime).toBeCloseTo(0, 5);
        expect(cross.executionTime).toBeCloseTo(3.5, 5);
        expect(cross.time).toBeCloseTo(3.5, 5);
    });

    test('effectiveCrossExecutionSec uses CSV fallback only when degenerate and segment is zero', () => {
        const oneMove = [{ move: 'R', timestamp: 5000 }];
        expect(effectiveCrossExecutionSec(oneMove, 0, 2.5)).toBeCloseTo(2.5, 5);
        expect(effectiveCrossExecutionSec(oneMove, 0.1, 2.5)).toBeCloseTo(0.1, 5);
        const twoMovesSameTs = [
            { move: 'R', timestamp: 100 },
            { move: 'U', timestamp: 100 },
        ];
        expect(effectiveCrossExecutionSec(twoMovesSameTs, 0, 1.2)).toBeCloseTo(1.2, 5);
        expect(effectiveCrossExecutionSec(oneMove, 0, 0)).toBe(0);
    });

    test('Cubeast 4-segment timing: F2L has preAuf, no postAuf', () => {
        const solves: Solve[] = parseCsv(cubeastSample, ',');
        const f2l1 = solves[0].steps[1];
        expect(f2l1.name).toBe('F2L Slot 1');
        expect(f2l1.preAufTime).toBeGreaterThan(0);
        expect(f2l1.postAufTime).toBeCloseTo(0, 3);
    });

    test('Cubeast 4-segment timing: PLL has preAuf; postAuf when trailing U moves', () => {
        const solves: Solve[] = parseCsv(cubeastSample, ',');
        const pll = solves[0].steps[6];
        expect(pll.name).toBe('PLL');
        expect(pll.preAufTime).toBeGreaterThan(0);
        // Sample PLL ends with R[25755] so no trailing U -> postAuf 0
        expect(pll.postAufTime).toBeCloseTo(0, 3);
    });

    test('Cubeast step executionTime equals preAufTime + coreExecution + postAufTime', () => {
        const solves: Solve[] = parseCsv(cubeastSample, ',');
        const solve = solves[0];
        for (const step of solve.steps) {
            const coreExec = Math.max(0, step.executionTime - step.preAufTime - step.postAufTime);
            expect(step.preAufTime + coreExec + step.postAufTime).toBeCloseTo(step.executionTime, 5);
        }
    });

    test('Acubemy 4-segment: solve has preAufTime and postAufTime summed from steps', () => {
        const solves: Solve[] = parseCsv(acubemySample, ',');
        const solve = solves[0];
        const sumPre = solve.steps.reduce((s, st) => s + st.preAufTime, 0);
        const sumPost = solve.steps.reduce((s, st) => s + st.postAufTime, 0);
        expect(solve.preAufTime).toBeCloseTo(sumPre, 3);
        expect(solve.postAufTime).toBeCloseTo(sumPost, 3);
    });

    test('Acubemy PLL with trailing U moves has postAufTime > 0', () => {
        const solves: Solve[] = parseCsv(acubemySample, ',');
        const pll = solves[0].steps[6];
        expect(pll.name).toBe('PLL');
        // Main sample PLL ends with U2' so should have postAuf
        expect(pll.postAufTime).toBeGreaterThan(0);
    });

    test('Acubemy before cutoff remaps AUF by cross face, on/after cutoff does not', () => {
        const csv = `solve_id,date,total_time,analysis_type,cross_face,solution,move_times,cross_moves,f2l_pair1_moves
100,2025-10-21T12:00:00.000Z,5000,CFOP,U,R D D R,0 100 300 500,R,D D R
101,2025-10-22T00:00:00.000Z,5000,CFOP,U,R D D R,0 100 300 500,R,D D R`;
        const solves: Solve[] = parseCsv(csv, ',');
        expect(solves.length).toBe(2);

        const beforeCutoff = solves[0];
        const onCutoff = solves[1];
        expect(beforeCutoff.rawSourceId).toBe('100');
        expect(onCutoff.rawSourceId).toBe('101');

        const beforeF2L1 = beforeCutoff.steps[1];
        const onCutoffF2L1 = onCutoff.steps[1];
        expect(beforeF2L1.name).toBe('F2L Slot 1');
        expect(onCutoffF2L1.name).toBe('F2L Slot 1');

        // Cross face U => D-based AUF before cutoff, so leading D moves become pre-AUF.
        expect(beforeF2L1.preAufTime).toBeCloseTo(0.4, 5);
        // On/after cutoff falls back to standard U-based AUF, so leading D is not AUF.
        expect(onCutoffF2L1.preAufTime).toBeCloseTo(0, 5);
    });

    test('PLL skip with only U moves: computeStepSegments treats all-U PLL as postAuf', () => {
        const moveTimings = [{ move: "U'", timestamp: 0 }, { move: "U2", timestamp: 500 }];
        const seg = computeStepSegments(moveTimings, null, StepName.PLL);
        expect(seg.preAuf).toBe(0);
        expect(seg.coreExecution).toBe(0);
        expect(seg.postAuf).toBeCloseTo(0.5, 5);
    });

    test('computeStepSegments supports custom AUF set', () => {
        const moveTimings = [{ move: "D", timestamp: 0 }, { move: "D2", timestamp: 500 }];
        const seg = computeStepSegments(moveTimings, null, StepName.PLL, aufMovesForFace('D'));
        expect(seg.preAuf).toBe(0);
        expect(seg.coreExecution).toBe(0);
        expect(seg.postAuf).toBeCloseTo(0.5, 5);
    });
});
