% Medical Math patient-specific photon research planning workflow.
% Input: a matRad CT/CST pair imported from one CT series and one RTSTRUCT.
% This workflow does not create, prescribe, approve, or validate clinical plans.

fprintf('MEDICALMATH_STAGE|initialization|Loading imported patient CT and structure data.\n');
fflush(stdout);

matRad_rc;
matRad_cfg = MatRad_Config.instance();
matRad_cfg.disableGUI = true;

configPath = getenv('MEDICALMATH_PATIENT_PLAN_CONFIG');
if isempty(configPath) || exist(configPath, 'file') ~= 2
    error('Medical Math patient planning configuration was not found.');
end

config = jsondecode(fileread(configPath));
load(char(config.patientDataPath), 'ct', 'cst');

if isempty(ct) || ~isfield(ct, 'cubeHU') || isempty(ct.cubeHU) || isempty(ct.cubeHU{1})
    error('The imported patient CT volume is missing or invalid.');
end
if isempty(cst) || size(cst, 2) < 6
    error('The imported patient structure set is missing or invalid.');
end

profile = config.structures;
fractionCount = double(config.numOfFractions);
if isempty(profile)
    error('No target and organ-at-risk roles were submitted.');
end

% Every imported structure must be explicitly assigned in the plan profile.
if numel(profile) ~= size(cst, 1)
    error('Every imported structure must have an explicit role assignment.');
end

fprintf('MEDICALMATH_STAGE|structure_profile|Applying manually reviewed structure roles and objectives.\n');
fflush(stdout);

seenNames = {};
targetCount = 0;
oarCount = 0;

% Clear the example objective lists and apply only explicitly submitted
% patient-structure objectives.
for structureIndex = 1:size(cst, 1)
    cst{structureIndex, 6} = {};
end

for profileIndex = 1:numel(profile)
    item = profile(profileIndex);
    structureName = char(item.name);
    structureIndex = find(strcmp(cst(:, 2), structureName), 1);

    if isempty(structureIndex)
        error('Selected structure "%s" is not in the imported CT/RTSTRUCT case.', structureName);
    end
    if any(strcmp(seenNames, structureName))
        error('Structure "%s" was assigned more than once.', structureName);
    end
    seenNames{end + 1} = structureName;

    indicesCell = cst{structureIndex, 4};
    if isempty(indicesCell) || ~iscell(indicesCell) || isempty(indicesCell{1})
        error('Structure "%s" has an empty voxel mask and cannot be planned.', structureName);
    end

    role = char(item.role);
    objectiveType = char(item.objectiveType);

    cst{structureIndex, 5}.alphaX = double(item.alphaX);
    cst{structureIndex, 5}.betaX = double(item.betaX);

    constraintType = char(item.constraintType);

    switch role
        case 'TARGET'
            targetCount = targetCount + 1;
            cst{structureIndex, 3} = 'TARGET';
            cst{structureIndex, 5}.Priority = 1;

            switch objectiveType
                case 'squaredDeviation'
                    targetObjective = DoseObjectives.matRad_SquaredDeviation( ...
                        double(item.penalty), ...
                        double(item.doseGyPerFraction) * fractionCount);
                case 'squaredUnderdosing'
                    targetObjective = DoseObjectives.matRad_SquaredUnderdosing( ...
                        double(item.penalty), ...
                        double(item.doseGyPerFraction) * fractionCount);
                otherwise
                    error('Target "%s" must use squared deviation or squared underdosing.', structureName);
            end
            cst{structureIndex, 6} = {struct(targetObjective)};

        case 'OAR'
            oarCount = oarCount + 1;
            cst{structureIndex, 3} = 'OAR';
            cst{structureIndex, 5}.Priority = 2;

            switch objectiveType
                case 'none'
                    cst{structureIndex, 6} = {};
                case 'squaredOverdosing'
                    oarObjective = DoseObjectives.matRad_SquaredOverdosing( ...
                        double(item.penalty), ...
                        double(item.doseGyPerFraction) * fractionCount);
                    cst{structureIndex, 6} = {struct(oarObjective)};
                case 'meanDose'
                    oarObjective = DoseObjectives.matRad_MeanDose( ...
                        double(item.penalty), ...
                        double(item.doseGyPerFraction) * fractionCount, 'Quadratic');
                    cst{structureIndex, 6} = {struct(oarObjective)};
                case 'eud'
                    oarObjective = DoseObjectives.matRad_EUD( ...
                        double(item.penalty), ...
                        double(item.doseGyPerFraction) * fractionCount, ...
                        double(item.eudExponent));
                    cst{structureIndex, 6} = {struct(oarObjective)};
                otherwise
                    error('Unsupported OAR objective "%s" for structure "%s".', objectiveType, structureName);
            end

        case 'ANATOMY'
            cst{structureIndex, 3} = 'OAR';
            cst{structureIndex, 5}.Priority = 3;
            cst{structureIndex, 6} = {};

        otherwise
            error('Unsupported role "%s" for structure "%s".', role, structureName);
    end

    % Apply an explicit hard dose constraint where the user configured one.
    % Dose parameters are fraction-scaled by matRad during optimization.
    constraintDose = [];
    if isfield(item, 'constraintDoseGyPerFraction') && ...
            ~isempty(item.constraintDoseGyPerFraction)
        % matRad internally divides dose parameters by the fraction count.
        % Convert the UI's Gy-per-fraction entry to course Gy before creating
        % objectives/constraints so the optimizer sees the intended value.
        constraintDose = double(item.constraintDoseGyPerFraction) * fractionCount;
    end

    switch constraintType
        case 'none'
            % No additional hard dose constraint.
        case 'minDose'
            if ~strcmp(role, 'TARGET') || isempty(constraintDose)
                error('Minimum-dose constraints are only valid for a configured TARGET.');
            end
            doseConstraint = DoseConstraints.matRad_MinMaxDose( ...
                constraintDose, Inf, 'approx');
            cst{structureIndex, 6}{end + 1} = struct(doseConstraint);
        case 'maxDose'
            if ~strcmp(role, 'OAR') || isempty(constraintDose)
                error('Maximum-dose constraints are only valid for a configured OAR.');
            end
            doseConstraint = DoseConstraints.matRad_MinMaxDose( ...
                0, constraintDose, 'approx');
            cst{structureIndex, 6}{end + 1} = struct(doseConstraint);
        case 'maxMeanDose'
            if ~strcmp(role, 'OAR') || isempty(constraintDose)
                error('Mean-dose constraints are only valid for a configured OAR.');
            end
            doseConstraint = DoseConstraints.matRad_MinMaxMeanDose( ...
                0, constraintDose);
            cst{structureIndex, 6}{end + 1} = struct(doseConstraint);
        otherwise
            error('Unsupported dose constraint "%s" for structure "%s".', constraintType, structureName);
    end
end

if targetCount < 1
    error('At least one manually reviewed TARGET structure is required.');
end
if oarCount < 1
    error('At least one structure must be classified as OAR.');
end

% Use the installed TG-119 plan object only as a source of matRad defaults.
% Its CT, CST, objectives and dose results are not used in this patient case.
load('TG119.mat', 'pln');

pln.numOfFractions = double(config.numOfFractions);
pln.radiationMode = 'photons';
pln.machine = 'Generic';
pln.bioModel = 'none';
pln.multScen = 'nomScen';

pln.propStf.bixelWidth = double(config.beamletWidthMm);
pln.propStf.gantryAngles = double(config.gantryAngles(:)');
pln.propStf.couchAngles = double(config.couchAngles(:)');
pln.propStf.isoCenter = matRad_getIsoCenter(cst, ct, 0);

gridResolution = double(config.doseGridResolutionMm);
pln.propDoseCalc.doseGrid.resolution.x = gridResolution;
pln.propDoseCalc.doseGrid.resolution.y = gridResolution;
pln.propDoseCalc.doseGrid.resolution.z = gridResolution;

pln.propOpt.quantityOpt = 'physicalDose';
pln.propOpt.optimizer = struct( ...
    'name', 'IPOPT', ...
    'options', struct( ...
        'max_iter', double(config.maxIterations), ...
        'tol', double(config.convergenceTolerance)));
pln.propOpt.runDAO = false;
pln.propSeq.runSequencing = logical(config.runSequencing);

fprintf('MEDICALMATH_STAGE|steering|Generating photon beam geometry for the imported CT.\n');
fflush(stdout);
stf = matRad_generateStf(ct, cst, pln);

fprintf('MEDICALMATH_STAGE|dose_influence|Calculating the patient-case dose influence matrix.\n');
fflush(stdout);
dij = matRad_calcDoseInfluence(ct, cst, stf, pln);

fprintf('MEDICALMATH_STAGE|fluence_optimization|Optimizing photon fluence with IPOPT.\n');
fflush(stdout);
resultGUI = matRad_fluenceOptimization(dij, cst, pln);

if logical(config.runSequencing)
    fprintf('MEDICALMATH_STAGE|sequencing|Running MLC sequencing.\n');
    fflush(stdout);
    resultGUI = matRad_sequencing(resultGUI, stf, dij, pln);
end

fprintf('MEDICALMATH_STAGE|plan_analysis|Calculating DVH and dose quality indicators.\n');
fflush(stdout);
resultGUI = matRad_planAnalysis(resultGUI, ct, cst, stf, pln);

outputMatPath = char(config.outputMatPath);
outputJsonPath = char(config.outputJsonPath);
save(outputMatPath, 'ct', 'cst', 'pln', 'stf', 'resultGUI', '-v7');

% Patient-plan analysis export. Dose volume arrays and metrics are retained
% for the website; full spatial dose is stored in MAT to avoid huge JSON files.
fractionCount = double(pln.numOfFractions);
exportData = struct();
exportData.project = 'Medical Math Educational Research';
exportData.plan = struct();
exportData.plan.name = 'Imported CT + RTSTRUCT photon research plan';
exportData.plan.dataset = 'Imported CT + RTSTRUCT';
exportData.plan.numOfFractions = fractionCount;
exportData.plan.radiationMode = 'photons';
exportData.plan.quantity = 'physicalDose';
exportData.plan.optimizer = 'IPOPT';
exportData.plan.machine = 'Generic';
exportData.plan.gantryAngles = double(pln.propStf.gantryAngles);
exportData.plan.couchAngles = double(pln.propStf.couchAngles);
exportData.plan.beamletWidthMm = double(pln.propStf.bixelWidth);
exportData.plan.doseGridResolutionMm = gridResolution;
exportData.plan.runSequencing = logical(config.runSequencing);
exportData.plan.runDAO = false;
exportData.plan.maxIterations = double(config.maxIterations);
exportData.plan.convergenceTolerance = double(config.convergenceTolerance);
exportData.plan.objectiveAndConstraintProfile = profile;
exportData.plan.doseInputConvention = 'All UI objective and constraint doses are entered in Gy per fraction; these values are converted to course Gy before matRad applies its internal fraction scaling.';

exportData.dose = struct();
exportData.dose.unit = 'Gy';
exportData.dose.convention = 'per_fraction';
exportData.dose.fractionCount = fractionCount;
exportData.dose.totalCourseMultiplier = fractionCount;

exportData.provenance = struct();
exportData.provenance.dataset = 'Imported CT + RTSTRUCT';
exportData.provenance.datasetType = 'User-supplied DICOM research dataset';
exportData.provenance.patientSpecific = true;
exportData.provenance.disclaimer = ...
    'Research computation only. Not clinically validated, not approved for treatment, and not for clinical decisions.';

exportData.structures = cell(1, numel(resultGUI.dvh));
for i = 1:numel(resultGUI.dvh)
    entry = struct();
    entry.name = char(resultGUI.dvh(i).name);
    entry.dvh = struct();

    doseGrid = double(resultGUI.dvh(i).doseGrid(:)');
    volumePoints = double(resultGUI.dvh(i).volumePoints(:)');

    if numel(doseGrid) ~= numel(volumePoints)
        error('DVH arrays have inconsistent lengths for structure %s.', entry.name);
    end

    entry.dvh.doseGrid = doseGrid;
    entry.dvh.doseGridPerFractionGy = doseGrid;
    entry.dvh.doseGridTotalCourseGy = doseGrid .* fractionCount;
    entry.dvh.volumePoints = volumePoints;

    entry.metrics = struct();
    entry.metricsPerFractionGy = struct();
    entry.metricsTotalCourseGy = struct();

    if i <= numel(resultGUI.qi)
        metricNames = fieldnames(resultGUI.qi(i));
        for j = 1:numel(metricNames)
            fieldName = metricNames{j};
            if strcmp(fieldName, 'name')
                continue;
            end
            value = resultGUI.qi(i).(fieldName);
            if isnumeric(value) && isscalar(value) && isfinite(value)
                entry.metrics.(fieldName) = double(value);
                if any(strcmp(fieldName, {'mean','std','max','min','D_2','D_5','D_95','D_98'}))
                    entry.metricsPerFractionGy.(fieldName) = double(value);
                    entry.metricsTotalCourseGy.(fieldName) = double(value) .* fractionCount;
                end
            end
        end
    end

    entry.role = '';
    for j = 1:numel(profile)
        if strcmp(char(profile(j).name), entry.name)
            entry.role = char(profile(j).role);
            break;
        end
    end

    exportData.structures{i} = entry;
end

% Keep a small dose-grid metadata record; full physicalDose remains in MAT.
doseSize = size(resultGUI.physicalDose);
exportData.dose.dimensions = double(doseSize);
exportData.dose.matFile = 'patient_plan.mat';

fileId = fopen(outputJsonPath, 'w');
if fileId < 0
    error('Could not create patient plan JSON output.');
end
fprintf(fileId, '%s', jsonencode(exportData));
fclose(fileId);

fprintf('MEDICALMATH_STAGE|completed|Patient photon research planning workflow completed.\n');
fflush(stdout);
