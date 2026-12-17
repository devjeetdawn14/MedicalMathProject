% Medical Math - matRad numerical result exporter
% Author: Devjeet Kumar Dawn
% Project ID: MM-DEVJEET-2026
% Educational and research use only.
%
% The original result fields are retained for compatibility.
% Additional fields distinguish per-fraction from total-course dose.

if ~exist('resultGUI', 'var')
    error('resultGUI not found. Run matRad_batch.m first.');
end

if ~exist('pln', 'var')
    error('Plan configuration not found. Run matRad_batch.m first.');
end

if ~isfield(resultGUI, 'physicalDose') || ...
        ~isfield(resultGUI, 'dvh') || ...
        ~isfield(resultGUI, 'qi')
    error('Required matRad result fields are missing.');
end

if ~isfield(pln, 'numOfFractions') || ...
        ~isnumeric(pln.numOfFractions) || ...
        ~isscalar(pln.numOfFractions) || ...
        pln.numOfFractions < 1
    error('A valid number of treatment fractions is required.');
end

fractionCount = double(pln.numOfFractions);
if ~isfinite(fractionCount) || fractionCount ~= fix(fractionCount)
    error('Treatment fraction count must be a positive finite integer.');
end

% Validate numerical dose and analysis outputs before any result is written.
physicalDose = resultGUI.physicalDose;
dvh = resultGUI.dvh;
qi = resultGUI.qi;
doseTypeValid = isnumeric(physicalDose);
doseRealValid = doseTypeValid && isreal(physicalDose);
doseNonEmpty = ~isempty(physicalDose);
doseDimensions = size(physicalDose);
doseIs3D = ndims(physicalDose) == 3;
doseNaNCount = NaN;
doseInfCount = NaN;
doseNegativeCount = NaN;
doseFiniteCount = NaN;
doseFiniteMinimum = NaN;
doseFiniteMaximum = NaN;

if doseRealValid && doseNonEmpty
    doseValues = double(physicalDose(:));
    finiteDoseMask = isfinite(doseValues);
    doseNaNCount = nnz(isnan(doseValues));
    doseInfCount = nnz(isinf(doseValues));
    doseNegativeCount = nnz(doseValues < 0);
    doseFiniteCount = nnz(finiteDoseMask);
    if any(finiteDoseMask)
        doseFiniteMinimum = min(doseValues(finiteDoseMask));
        doseFiniteMaximum = max(doseValues(finiteDoseMask));
    end
end

if ~doseTypeValid || ~doseRealValid || ~doseNonEmpty || ~doseIs3D || ...
        ~isfinite(doseNaNCount) || doseNaNCount > 0 || ...
        ~isfinite(doseInfCount) || doseInfCount > 0 || ...
        ~isfinite(doseNegativeCount) || doseNegativeCount > 0
    error(['Result integrity validation failed for physicalDose: ' ...
        'numeric=%d, real=%d, nonEmpty=%d, ndims=%d, size=[%s], ' ...
        'finiteVoxels=%g, NaN=%g, Inf=%g, negative=%g, ' ...
        'finiteMinGy=%g, finiteMaxGy=%g.'], ...
        doseTypeValid, doseRealValid, doseNonEmpty, ndims(physicalDose), ...
        num2str(doseDimensions), doseFiniteCount, doseNaNCount, ...
        doseInfCount, doseNegativeCount, doseFiniteMinimum, doseFiniteMaximum);
end
if ~isstruct(dvh) || isempty(dvh) || ~isstruct(qi) || numel(qi) ~= numel(dvh)
    error('Result integrity validation failed: DVH and quality-indicator structure counts do not match.');
end
if exist('cst', 'var') && iscell(cst) && size(cst, 2) >= 4
    if size(physicalDose, 1) * size(physicalDose, 2) * size(physicalDose, 3) < 1
        error('Result integrity validation failed: physical dose grid is empty.');
    end
end

for validationIndex = 1:numel(dvh)
    if ~isfield(dvh(validationIndex), 'name') || ...
            ~isfield(dvh(validationIndex), 'doseGrid') || ...
            ~isfield(dvh(validationIndex), 'volumePoints')
        error('Result integrity validation failed: DVH %d is missing required fields.', validationIndex);
    end
    dvhName = strtrim(char(dvh(validationIndex).name));
    doseAxis = double(dvh(validationIndex).doseGrid(:));
    volumeAxis = double(dvh(validationIndex).volumePoints(:));
    if isempty(dvhName) || isempty(doseAxis) || numel(doseAxis) ~= numel(volumeAxis) || ...
            any(~isfinite(doseAxis)) || any(~isfinite(volumeAxis)) || ...
            any(doseAxis < 0) || any(volumeAxis < 0) || any(volumeAxis > 100)
        error('Result integrity validation failed: DVH arrays for structure %d are invalid.', validationIndex);
    end
    if any(diff(doseAxis) < -1e-9) || any(diff(volumeAxis) > 1e-7)
        error('Result integrity validation failed: DVH for structure "%s" is not ordered by ascending dose and descending volume.', dvhName);
    end
    if isfield(qi(validationIndex), 'name') && ...
            ~strcmp(strtrim(char(qi(validationIndex).name)), dvhName)
        error('Result integrity validation failed: DVH and quality-indicator names do not match.');
    end
end

if exist('dij', 'var') && isstruct(dij) && isfield(dij, 'ctGrid') && ...
        isstruct(dij.ctGrid) && isfield(dij.ctGrid, 'dimensions')
    ctGridDimensions = double(dij.ctGrid.dimensions(:)');
    if numel(ctGridDimensions) ~= 3 || any(~isfinite(ctGridDimensions)) || ...
            any(ctGridDimensions < 1) || any(ctGridDimensions ~= fix(ctGridDimensions)) || ...
            ~isequal(ctGridDimensions, double(size(physicalDose)))
        error('Result integrity validation failed: physical dose dimensions do not match the native CT grid.');
    end
end

if isfield(resultGUI, 'MU')
    MU = resultGUI.MU;
else
    MU = [];
end

if isfield(resultGUI, 'w')
    w = resultGUI.w;
else
    w = [];
end

if isfield(resultGUI, 'wSequenced')
    wSequenced = resultGUI.wSequenced;
else
    wSequenced = [];
end

scriptDir = fileparts(mfilename('fullpath'));
if exist('medicalMathConfig', 'var') && ...
        isfield(medicalMathConfig, 'outputDirectory') && ...
        ~isempty(medicalMathConfig.outputDirectory)
    outputDir = char(medicalMathConfig.outputDirectory);
else
    outputDir = fullfile(scriptDir, 'exports');
end

if ~exist(outputDir, 'dir')
    mkdir(outputDir);
end

matPath = fullfile(outputDir, 'matRad_numeric_results.mat');

doseGridMetadata = struct();
ctGridMetadata = struct();
if exist('dij', 'var') && isstruct(dij)
    if isfield(dij, 'doseGrid')
        doseGridMetadata = dij.doseGrid;
    end
    if isfield(dij, 'ctGrid')
        ctGridMetadata = dij.ctGrid;
    end
end

if ~exist('fourDAccumulatedDose', 'var')
    fourDAccumulatedDose = [];
end
if ~exist('fourDMetadata', 'var') || ~isstruct(fourDMetadata)
    fourDMetadata = struct('available', false, ...
        'method', 'not_requested', ...
        'note', 'No 4D dose accumulation was exported.');
end

biologicalQuantityNames = {'effect', 'RBExDose', 'RBE', 'alpha', 'beta', 'BED'};
biologicalQuantities = struct();
for biologicalIndex = 1:numel(biologicalQuantityNames)
    biologicalName = biologicalQuantityNames{biologicalIndex};
    if isfield(resultGUI, biologicalName) && ...
            isnumeric(resultGUI.(biologicalName)) && ...
            isequal(size(resultGUI.(biologicalName)), size(physicalDose))
        biologicalQuantities.(biologicalName) = double(resultGUI.(biologicalName));
    end
end

fprintf('MEDICALMATH_STAGE|export_mat|Saving numerical MAT results.\n');
fflush(stdout);
save('-mat7-binary', matPath, ...
    'physicalDose', 'dvh', 'qi', ...
    'MU', 'w', 'wSequenced', 'doseGridMetadata', 'ctGridMetadata', ...
    'fourDAccumulatedDose', 'fourDMetadata', 'biologicalQuantities');

% -------------------------------------------------------
% JSON metadata
% -------------------------------------------------------

exportData = struct();

exportData.project = 'matRad Educational Research';

exportData.plan = struct();
if exist('medicalMathConfig', 'var') && ...
        isfield(medicalMathConfig, 'planName')
    exportData.plan.name = char(medicalMathConfig.planName);
else
    exportData.plan.name = 'TG-119 demonstration plan';
end
if exist('medicalMathConfig', 'var') && ...
        isfield(medicalMathConfig, 'datasetLabel')
    exportData.plan.dataset = char(medicalMathConfig.datasetLabel);
else
    exportData.plan.dataset = 'TG-119';
end
if exist('medicalMathConfig', 'var') && ...
        isfield(medicalMathConfig, 'dataset')
    exportData.plan.datasetId = char(medicalMathConfig.dataset);
else
    exportData.plan.datasetId = 'TG119';
end
exportData.plan.numOfFractions = fractionCount;

if isfield(pln, 'machine')
    exportData.plan.machine = char(pln.machine);
else
    exportData.plan.machine = 'unknown';
end
if isfield(pln, 'propDoseCalc') && isfield(pln.propDoseCalc, 'engine')
    exportData.plan.doseEngine = char(pln.propDoseCalc.engine);
else
    exportData.plan.doseEngine = 'matRad default';
end
if isfield(pln, 'propStf') && isfield(pln.propStf, 'bixelWidth')
    exportData.plan.lateralSpotOrBeamletSpacingMm = double(pln.propStf.bixelWidth);
end
if isfield(pln, 'propStf') && isfield(pln.propStf, 'longitudinalSpotSpacing')
    exportData.plan.longitudinalSpotSpacingMm = double(pln.propStf.longitudinalSpotSpacing);
end
if isfield(pln, 'propSeq') && isfield(pln.propSeq, 'runSequencing')
    exportData.plan.mlcSequencing = logical(pln.propSeq.runSequencing);
else
    exportData.plan.mlcSequencing = false;
end

if isfield(pln, 'radiationMode')
    exportData.plan.radiationMode = char(pln.radiationMode);
else
    exportData.plan.radiationMode = 'unknown';
end

if isfield(pln, 'propOpt') && isfield(pln.propOpt, 'quantityOpt')
    exportData.plan.quantity = char(pln.propOpt.quantityOpt);
else
    exportData.plan.quantity = 'physicalDose';
end

if isfield(pln, 'propOpt') && isfield(pln.propOpt, 'optimizer')
    optimizerConfig = pln.propOpt.optimizer;
    if isstruct(optimizerConfig) && isfield(optimizerConfig, 'name')
        exportData.plan.optimizer = char(optimizerConfig.name);
    elseif ischar(optimizerConfig)
        exportData.plan.optimizer = optimizerConfig;
    else
        exportData.plan.optimizer = 'unknown';
    end
else
    exportData.plan.optimizer = 'unknown';
end

exportData.dose = struct();
exportData.dose.unit = 'Gy';
exportData.dose.convention = 'per_fraction';
exportData.dose.fractionCount = fractionCount;
exportData.dose.totalCourseMultiplier = fractionCount;

exportData.fourD = fourDMetadata;
if ~isfield(exportData.fourD, 'available')
    exportData.fourD.available = false;
end
if ~isfield(exportData.fourD, 'completed')
    exportData.fourD.completed = false;
end

exportData.biologicalAnalysis = struct();
exportData.biologicalAnalysis.available = ~isempty(fieldnames(biologicalQuantities));
exportData.biologicalAnalysis.model = 'none';
exportData.biologicalAnalysis.optimizationQuantity = 'physicalDose';
exportData.biologicalAnalysis.method = 'matRad biological model outputs and/or voxelwise linear-quadratic post-processing';
exportData.biologicalAnalysis.quantities = fieldnames(biologicalQuantities)';
exportData.biologicalAnalysis.note = ...
    'Biological and RBE quantities are model-specific research outputs. Verify selected machine/model compatibility and parameter provenance; not for clinical decisions.';
if exist('medicalMathConfig', 'var') && isfield(medicalMathConfig, 'biologicalMetadata')
    bioMeta = medicalMathConfig.biologicalMetadata;
    if isfield(bioMeta, 'available')
        exportData.biologicalAnalysis.available = logical(bioMeta.available) || ...
            exportData.biologicalAnalysis.available;
    end
    if isfield(bioMeta, 'model')
        exportData.biologicalAnalysis.model = char(bioMeta.model);
    end
    if isfield(bioMeta, 'optimizationQuantity')
        exportData.biologicalAnalysis.optimizationQuantity = char(bioMeta.optimizationQuantity);
    end
    if isfield(bioMeta, 'method')
        exportData.biologicalAnalysis.method = char(bioMeta.method);
    end
    if isfield(bioMeta, 'rbeConvention')
        exportData.biologicalAnalysis.rbeConvention = char(bioMeta.rbeConvention);
    end
end


exportData.provenance = struct();
exportData.provenance.dataset = exportData.plan.dataset;
if strcmp(exportData.plan.datasetId, 'TG119')
    exportData.provenance.datasetType = 'matRad TG-119 demonstration dataset';
elseif any(strcmp(exportData.plan.datasetId, {'PROSTATE', 'LIVER', 'HEAD_AND_NECK'}))
    exportData.provenance.datasetType = 'matRad CORT research dataset';
else
    exportData.provenance.datasetType = 'User-supplied CT + RTSTRUCT research dataset';
end
exportData.provenance.patientSpecific = false;
if exist('medicalMathConfig', 'var') && ...
        isfield(medicalMathConfig, 'patientSpecific')
    exportData.provenance.patientSpecific = logical(medicalMathConfig.patientSpecific);
end
exportData.provenance.clinicallyValidated = false;
exportData.provenance.exportedAtUtc = datestr(now, 'yyyy-mm-ddTHH:MM:SS');
exportData.provenance.resultIntegrityValidated = true;
exportData.provenance.validationChecks = { ...
    'finite non-negative 3D physical dose', ...
    'matching DVH and quality-indicator structure counts', ...
    'finite monotonic DVH dose and volume axes', ...
    'DVH dose and volume bounds', ...
    'native CT-grid dimension agreement when grid metadata is available'};
exportData.provenance.disclaimer = ...
    'Educational and research results only. Not for clinical decisions.';

% Dose-valued indicators calculated on the physicalDose cube.
% -------------------------------------------------------
% Executed planning configuration metadata
% -------------------------------------------------------

exportData.plan.machine = char(pln.machine);
if isfield(pln, 'propStf') && isfield(pln.propStf, 'isoCenter')
    exportData.plan.isocenterMm = double(pln.propStf.isoCenter(:)');
end
if isfield(pln, 'propDoseCalc') && isfield(pln.propDoseCalc, 'engine') && ...
        (ischar(pln.propDoseCalc.engine) || isstring(pln.propDoseCalc.engine))
    exportData.plan.doseCalculationEngine = char(pln.propDoseCalc.engine);
else
    exportData.plan.doseCalculationEngine = 'matRad default engine';
end
if exist('stf', 'var')
    exportData.plan.beamCount = double(numel(stf));
    if isfield(stf, 'totalNumOfBixels')
        exportData.plan.totalBixels = double(sum([stf.totalNumOfBixels]));
    end
end
exportData.plan.gantryAngles = double(pln.propStf.gantryAngles);
exportData.plan.couchAngles = double(pln.propStf.couchAngles);
exportData.plan.beamletWidthMm = double(pln.propStf.bixelWidth);
exportData.plan.doseGridResolutionMm = double(pln.propDoseCalc.doseGrid.resolution.x);
exportData.plan.runSequencing = logical(pln.propSeq.runSequencing);
exportData.plan.sequencingLevel = double(pln.propSeq.sequencingLevel);
exportData.plan.runDAO = logical(pln.propOpt.runDAO);
exportData.plan.maxIterations = double(pln.propOpt.maxIter);
if exist('medicalMathConfig', 'var') && ...
        isfield(medicalMathConfig, 'convergenceTolerance')
    exportData.plan.convergenceTolerance = ...
        double(medicalMathConfig.convergenceTolerance);
elseif isstruct(pln.propOpt.optimizer) && ...
        isfield(pln.propOpt.optimizer, 'options') && ...
        isfield(pln.propOpt.optimizer.options, 'tol')
    exportData.plan.convergenceTolerance = ...
        double(pln.propOpt.optimizer.options.tol);
else
    exportData.plan.convergenceTolerance = NaN;
end

% Export solver status and scalar diagnostics where matRad provides them.
exportData.optimization = struct();
if isfield(resultGUI, 'info') && isstruct(resultGUI.info)
    infoNames = fieldnames(resultGUI.info);
    for infoIndex = 1:numel(infoNames)
        infoName = infoNames{infoIndex};
        infoValue = resultGUI.info.(infoName);
        if isnumeric(infoValue) && isscalar(infoValue) && isfinite(infoValue)
            exportData.optimization.(infoName) = double(infoValue);
        elseif islogical(infoValue) && isscalar(infoValue)
            exportData.optimization.(infoName) = logical(infoValue);
        elseif ischar(infoValue)
            exportData.optimization.(infoName) = infoValue;
        end
    end
end
if isfield(resultGUI, 'usedOptimizer')
    try
        [statusMessage, statusFlag] = resultGUI.usedOptimizer.getStatus();
        exportData.optimization.statusMessage = char(statusMessage);
        exportData.optimization.statusFlag = double(statusFlag);
    catch
        exportData.optimization.statusMessage = 'Optimizer status unavailable';
    end
end
exportData.optimization.maxIterations = double(pln.propOpt.maxIter);

% Optional independent forward-dose verification. The values compare a
% direct dose-engine pass from optimized fluence weights with the dose
% reconstructed from the optimized dose-influence matrix.
exportData.forwardDoseVerification = struct();
exportData.forwardDoseVerification.requested = false;
exportData.forwardDoseVerification.completed = false;
exportData.forwardDoseVerification.comparison = 'not_requested';
if exist('medicalMathConfig', 'var') && ...
        isfield(medicalMathConfig, 'forwardDoseVerification') && ...
        isstruct(medicalMathConfig.forwardDoseVerification)
    exportData.forwardDoseVerification = medicalMathConfig.forwardDoseVerification;
elseif exist('planConfig', 'var') && ...
        isfield(planConfig, 'forwardDoseVerification') && ...
        isstruct(planConfig.forwardDoseVerification)
    exportData.forwardDoseVerification = planConfig.forwardDoseVerification;
end
exportData.optimization.convergenceTolerance = ...
    exportData.plan.convergenceTolerance;

if isfield(medicalMathConfig, 'objectives')
    exportData.plan.objectives = medicalMathConfig.objectives;
else
    exportData.plan.objectives = struct();
end
if isfield(medicalMathConfig, 'objectiveDefinitions')
    exportData.plan.objectiveDefinitions = medicalMathConfig.objectiveDefinitions;
else
    exportData.plan.objectiveDefinitions = [];
end
if isfield(medicalMathConfig, 'constraintDefinitions')
    exportData.plan.constraintDefinitions = medicalMathConfig.constraintDefinitions;
else
    exportData.plan.constraintDefinitions = [];
end
if isfield(medicalMathConfig, 'roleReview')
    review = medicalMathConfig.roleReview;
    if isfield(review, 'reviewedAt')
        exportData.plan.structureRolesReviewedAt = char(review.reviewedAt);
    end
    if isfield(review, 'targetCount')
        exportData.plan.reviewedTargetCount = double(review.targetCount);
    end
    if isfield(review, 'oarCount')
        exportData.plan.reviewedOarCount = double(review.oarCount);
    end
    if isfield(review, 'ignoredCount')
        exportData.plan.ignoredStructureCount = double(review.ignoredCount);
    end
    if isfield(review, 'roles')
        exportData.plan.reviewedStructureRoles = review.roles;
    end
end
exportData.plan.objectiveDoseConvention = ...
    'Objective dose parameters are per-fraction Gy.';

% Summarize the dose-influence data without copying the large sparse matrix
% into JSON. The full numeric calculation remains in the MAT result artifact.
exportData.doseInfluence = struct();
exportData.doseInfluence.available = false;
if exist('dij', 'var') && isstruct(dij)
    exportData.doseInfluence.available = true;
    if isfield(dij, 'numOfBeams')
        exportData.doseInfluence.beamCount = double(dij.numOfBeams);
    end
    if isfield(dij, 'totalNumOfBixels')
        exportData.doseInfluence.bixelCount = double(dij.totalNumOfBixels);
    end
    if isfield(dij, 'totalNumOfRays')
        exportData.doseInfluence.rayCount = double(dij.totalNumOfRays);
    end
    if isfield(dij, 'doseGrid') && isfield(dij.doseGrid, 'dimensions')
        exportData.doseInfluence.doseGridDimensionsYXZ = ...
            double(dij.doseGrid.dimensions);
        exportData.doseInfluence.doseGridVoxelCount = ...
            double(dij.doseGrid.numOfVoxels);
    end
    if isfield(dij, 'physicalDose') && iscell(dij.physicalDose) && ...
            ~isempty(dij.physicalDose) && isnumeric(dij.physicalDose{1})
        influenceMatrix = dij.physicalDose{1};
        exportData.doseInfluence.matrixRows = double(size(influenceMatrix, 1));
        exportData.doseInfluence.matrixColumns = double(size(influenceMatrix, 2));
        exportData.doseInfluence.nonzeroEntries = double(nnz(influenceMatrix));
    end
end

% Provide a downsampled, geometry-labelled physical-dose volume for the
% browser's interactive calculated-dose viewers. matRad separates the
% optimization dose grid from the CT grid; resultGUI.physicalDose is stored
% in CT dimensions. Prefer ctGrid coordinates and only fall back to doseGrid
% when its axes match the physical-dose cube exactly.
exportData.dosePreview = struct();
exportData.dosePreview.available = false;
exportData.dosePreview.reason = ...
    'No CT-grid or dose-grid coordinates matched the exported physical-dose volume.';

previewGridName = '';
axisX = [];
axisY = [];
axisZ = [];

if exist('dij', 'var') && isstruct(dij) && isnumeric(physicalDose) && ...
        ndims(physicalDose) == 3
    doseY = size(physicalDose, 1);
    doseX = size(physicalDose, 2);
    doseZ = size(physicalDose, 3);

    % The CT grid is first because matRad's resultGUI.physicalDose cube is
    % defined in CT dimensions. The coarser dose grid is only a valid fallback
    % when its coordinate lengths also match the dose cube.
    candidateGridNames = {'ctGrid', 'doseGrid'};
    for gridIndex = 1:numel(candidateGridNames)
        candidateName = candidateGridNames{gridIndex};
        if ~isfield(dij, candidateName)
            continue;
        end

        candidateGrid = dij.(candidateName);
        if ~isstruct(candidateGrid) || ...
                ~all(isfield(candidateGrid, {'x', 'y', 'z'}))
            continue;
        end

        candidateX = double(candidateGrid.x(:)');
        candidateY = double(candidateGrid.y(:)');
        candidateZ = double(candidateGrid.z(:)');

        axesAreValid = ...
            all(isfinite(candidateX)) && all(isfinite(candidateY)) && ...
            all(isfinite(candidateZ)) && ...
            doseX == numel(candidateX) && ...
            doseY == numel(candidateY) && ...
            doseZ == numel(candidateZ) && ...
            doseX > 1 && doseY > 1 && doseZ > 1;

        if axesAreValid
            axisX = candidateX;
            axisY = candidateY;
            axisZ = candidateZ;
            previewGridName = candidateName;
            break;
        end
    end

    if ~isempty(previewGridName)
        sampleLimit = 750000;
        stride = max(1, ceil((double(doseX) * double(doseY) * double(doseZ) / ...
            sampleLimit) ^ (1 / 3)));
        xIndices = unique([1:stride:doseX, doseX]);
        yIndices = unique([1:stride:doseY, doseY]);
        zIndices = unique([1:stride:doseZ, doseZ]);

        sampledDose = double(physicalDose(yIndices, xIndices, zIndices));
        sampledDose(~isfinite(sampledDose)) = 0;

        finiteDose = sampledDose(isfinite(sampledDose));
        if ~isempty(finiteDose)
            exportData.dosePreview.available = true;
            exportData.dosePreview.reason = '';
            exportData.dosePreview.coordinateGrid = previewGridName;
            exportData.dosePreview.unit = 'Gy';
            exportData.dosePreview.convention = 'per_fraction';
            exportData.dosePreview.fractionCount = fractionCount;
            exportData.dosePreview.gridDimensionsXYZ = ...
                [double(doseX), double(doseY), double(doseZ)];
            exportData.dosePreview.sampledDimensionsXYZ = ...
                [double(numel(xIndices)), double(numel(yIndices)), ...
                 double(numel(zIndices))];
            exportData.dosePreview.samplingStride = double(stride);
            exportData.dosePreview.xMm = axisX(xIndices);
            exportData.dosePreview.yMm = axisY(yIndices);
            exportData.dosePreview.zMm = axisZ(zIndices);
            exportData.dosePreview.minGyPerFraction = double(min(finiteDose));
            exportData.dosePreview.maxGyPerFraction = double(max(finiteDose));
            exportData.dosePreview.physicalDoseGyPerFraction = sampledDose;
            exportData.dosePreview.arrayOrder = ...
                'Y,X,Z; array access is physicalDoseGyPerFraction[y][x][z].';
        end
    end
end


exportData.dosePreviewBiological = struct();
bioUnits = struct();
bioUnits.effect = 'LQ effect (model units)';
bioUnits.RBExDose = 'Gy(RBE)';
bioUnits.RBE = 'dimensionless';
bioUnits.alpha = 'Gy^-1';
bioUnits.beta = 'Gy^-2';
bioUnits.BED = 'Gy BED';
bioIsDose = struct();
bioIsDose.effect = false;
bioIsDose.RBExDose = true;
bioIsDose.RBE = false;
bioIsDose.alpha = false;
bioIsDose.beta = false;
bioIsDose.BED = true;

if exportData.dosePreview.available
    bioNames = fieldnames(biologicalQuantities);
    for biologicalIndex = 1:numel(bioNames)
        biologicalName = bioNames{biologicalIndex};
        bioCube = biologicalQuantities.(biologicalName);
        sampledBio = double(bioCube(yIndices, xIndices, zIndices));
        sampledBio(~isfinite(sampledBio)) = 0;

        bioPreview = struct();
        bioPreview.available = true;
        bioPreview.reason = '';
        bioPreview.quantity = biologicalName;
        bioPreview.label = biologicalName;
        bioPreview.unit = bioUnits.(biologicalName);
        bioPreview.label = biologicalName;
        bioPreview.isDoseQuantity = logical(bioIsDose.(biologicalName));
        bioPreview.convention = 'per_fraction';
        bioPreview.fractionCount = fractionCount;
        if ~bioPreview.isDoseQuantity
            bioPreview.fractionCount = 1;
        end
        bioPreview.minGyPerFraction = double(min(sampledBio(:)));
        bioPreview.maxGyPerFraction = double(max(sampledBio(:)));
        bioPreview.physicalDoseGyPerFraction = sampledBio;
        bioPreview.coordinateGrid = previewGridName;
        bioPreview.gridDimensionsXYZ = ...
            [double(size(bioCube, 2)), double(size(bioCube, 1)), double(size(bioCube, 3))];
        bioPreview.sampledDimensionsXYZ = ...
            [double(numel(xIndices)), double(numel(yIndices)), double(numel(zIndices))];
        bioPreview.samplingStride = double(stride);
        bioPreview.xMm = axisX(xIndices);
        bioPreview.yMm = axisY(yIndices);
        bioPreview.zMm = axisZ(zIndices);
        finiteValues = sampledBio(isfinite(sampledBio));
        bioPreview.minimum = double(min(finiteValues));
        bioPreview.maximum = double(max(finiteValues));
        bioPreview.valuesYXZ = sampledBio;
        bioPreview.arrayOrder = 'Y,X,Z; valuesYXZ[y][x][z].';
        exportData.dosePreviewBiological.(biologicalName) = bioPreview;
    end
end

% Optional accumulated 4D physical-dose preview. matRad returns this
% dose on the native CT voxel grid, which may differ from the optimized dose grid.
exportData.dosePreviewFourD = struct();
exportData.dosePreviewFourD.available = false;
exportData.dosePreviewFourD.reason = 'No completed 4D dose accumulation was exported.';
if isfield(exportData.fourD, 'available') && ...
        logical(exportData.fourD.available) && ...
        isfield(exportData.fourD, 'completed') && ...
        logical(exportData.fourD.completed) && ...
        isnumeric(fourDAccumulatedDose) && ~isempty(fourDAccumulatedDose)
    fourDY = size(fourDAccumulatedDose, 1);
    fourDX = size(fourDAccumulatedDose, 2);
    fourDZ = size(fourDAccumulatedDose, 3);
    fourDAxisX = [];
    fourDAxisY = [];
    fourDAxisZ = [];
    fourDGridName = '';

    candidateGridNames = {'ctGrid', 'doseGrid'};
    for fourDGridIndex = 1:numel(candidateGridNames)
        candidateName = candidateGridNames{fourDGridIndex};
        if ~exist('dij', 'var') || ~isfield(dij, candidateName)
            continue;
        end
        candidateGrid = dij.(candidateName);
        if ~isstruct(candidateGrid) || ...
                ~all(isfield(candidateGrid, {'x', 'y', 'z'}))
            continue;
        end

        candidateX = double(candidateGrid.x(:)');
        candidateY = double(candidateGrid.y(:)');
        candidateZ = double(candidateGrid.z(:)');
        if numel(candidateX) == fourDX && ...
                numel(candidateY) == fourDY && ...
                numel(candidateZ) == fourDZ && ...
                all(isfinite(candidateX)) && ...
                all(isfinite(candidateY)) && ...
                all(isfinite(candidateZ))
            fourDAxisX = candidateX;
            fourDAxisY = candidateY;
            fourDAxisZ = candidateZ;
            fourDGridName = candidateName;
            break;
        end
    end

    if isempty(fourDGridName) && exist('ct', 'var') && isstruct(ct)
        % The accumulated dose is on the native CT grid. Build its world
        % axes from the original CT metadata when dij does not expose them.
        try
            nativeCtGrid = matRad_getWorldAxes(ct);
            if all(isfield(nativeCtGrid, {'x', 'y', 'z'}))
                candidateX = double(nativeCtGrid.x(:)');
                candidateY = double(nativeCtGrid.y(:)');
                candidateZ = double(nativeCtGrid.z(:)');
                if numel(candidateX) == fourDX && ...
                        numel(candidateY) == fourDY && ...
                        numel(candidateZ) == fourDZ && ...
                        all(isfinite(candidateX)) && ...
                        all(isfinite(candidateY)) && ...
                        all(isfinite(candidateZ))
                    fourDAxisX = candidateX;
                    fourDAxisY = candidateY;
                    fourDAxisZ = candidateZ;
                    fourDGridName = 'nativeCT';
                end
            end
        catch
            % Report an unavailable preview below; do not guess the grid.
        end
    end

    if isempty(fourDGridName)
        exportData.dosePreviewFourD.reason = ...
            'The native CT grid axes were not available for the accumulated 4D dose preview.';
    else
        fourDSampleLimit = 750000;
        fourDStride = max(1, ceil((double(fourDX) * double(fourDY) * double(fourDZ) / ...
            fourDSampleLimit) ^ (1 / 3)));
        fourDXIndices = unique([1:fourDStride:fourDX, fourDX]);
        fourDYIndices = unique([1:fourDStride:fourDY, fourDY]);
        fourDZIndices = unique([1:fourDStride:fourDZ, fourDZ]);

        sampledFourDDose = double(fourDAccumulatedDose( ...
            fourDYIndices, fourDXIndices, fourDZIndices));
        sampledFourDDose(~isfinite(sampledFourDDose)) = 0;
        exportData.dosePreviewFourD.available = true;
        exportData.dosePreviewFourD.reason = '';
        exportData.dosePreviewFourD.coordinateGrid = fourDGridName;
        exportData.dosePreviewFourD.unit = 'Gy';
        exportData.dosePreviewFourD.convention = 'per_fraction';
        exportData.dosePreviewFourD.fractionCount = fractionCount;
        exportData.dosePreviewFourD.gridDimensionsXYZ = ...
            [double(fourDX), double(fourDY), double(fourDZ)];
        exportData.dosePreviewFourD.sampledDimensionsXYZ = ...
            [double(numel(fourDXIndices)), double(numel(fourDYIndices)), ...
             double(numel(fourDZIndices))];
        exportData.dosePreviewFourD.samplingStride = double(fourDStride);
        exportData.dosePreviewFourD.xMm = fourDAxisX(fourDXIndices);
        exportData.dosePreviewFourD.yMm = fourDAxisY(fourDYIndices);
        exportData.dosePreviewFourD.zMm = fourDAxisZ(fourDZIndices);
        exportData.dosePreviewFourD.minGyPerFraction = double(min(sampledFourDDose(:)));
        exportData.dosePreviewFourD.maxGyPerFraction = double(max(sampledFourDDose(:)));
        exportData.dosePreviewFourD.physicalDoseGyPerFraction = sampledFourDDose;
        exportData.dosePreviewFourD.arrayOrder = ...
            'Y,X,Z; array access is physicalDoseGyPerFraction[y][x][z].';
        exportData.dosePreviewFourD.coverage = ...
            'Dose values are accumulated on the union of reviewed structure masks.';
    end
end

doseMetricNames = {
    'mean', 'std', 'max', 'min', ...
    'D_2', 'D_5', 'D_95', 'D_98'
};

exportData.structures = cell(1, numel(dvh));

for i = 1:numel(dvh)

    entry = struct();
    entry.name = char(dvh(i).name);

    entry.biologicalParameters = struct();
    entry.biologicalParameters.available = false;
    if exist('cst', 'var') && iscell(cst) && size(cst, 2) >= 5
        cstIndex = [];
        for cstCursor = 1:size(cst, 1)
            if strcmp(strtrim(char(cst{cstCursor, 2})), strtrim(entry.name))
                cstIndex = cstCursor;
                break;
            end
        end
        if ~isempty(cstIndex)
            tissueMetadata = cst{cstIndex, 5};
            if isstruct(tissueMetadata) && ...
                    isfield(tissueMetadata, 'alphaX') && ...
                    isfield(tissueMetadata, 'betaX')
                alphaX = double(tissueMetadata.alphaX);
                betaX = double(tissueMetadata.betaX);
                if isscalar(alphaX) && isscalar(betaX) && ...
                        isfinite(alphaX) && isfinite(betaX) && ...
                        alphaX > 0 && betaX > 0
                    entry.biologicalParameters.available = true;
                    entry.biologicalParameters.alphaX = alphaX;
                    entry.biologicalParameters.betaX = betaX;
                    entry.biologicalParameters.alphaBetaRatioGy = alphaX / betaX;
                    exportData.biologicalAnalysis.available = true;
                end
            end
        end
    end

    entry.dvh = struct();

    doseGridPerFraction = double(dvh(i).doseGrid(:)');
    volumePoints = double(dvh(i).volumePoints(:)');

    if numel(doseGridPerFraction) ~= numel(volumePoints)
        error('DVH arrays have inconsistent lengths for structure %s.', ...
            entry.name);
    end

    entry.dvh.doseGrid = doseGridPerFraction;
    entry.dvh.doseGridPerFractionGy = doseGridPerFraction;
    entry.dvh.doseGridTotalCourseGy = ...
        doseGridPerFraction .* fractionCount;
    entry.dvh.volumePoints = volumePoints;

    entry.biologicalDvh = struct();
    entry.biologicalMetrics = struct();
    if exist('cst', 'var') && iscell(cst) && size(cst, 2) >= 4
        structureMaskIndex = [];
        for maskCursor = 1:size(cst, 1)
            if strcmp(strtrim(char(cst{maskCursor, 2})), strtrim(entry.name))
                structureMaskIndex = maskCursor;
                break;
            end
        end

        if ~isempty(structureMaskIndex)
            voxelIndices = cst{structureMaskIndex, 4};
            if iscell(voxelIndices) && ~isempty(voxelIndices)
                voxelIndices = voxelIndices{1};
            end
            voxelIndices = double(voxelIndices(:));
            voxelIndices = voxelIndices( ...
                isfinite(voxelIndices) & voxelIndices >= 1 & ...
                voxelIndices <= numel(physicalDose) & ...
                voxelIndices == floor(voxelIndices));

            bioNames = fieldnames(biologicalQuantities);
            for biologicalIndex = 1:numel(bioNames)
                biologicalName = bioNames{biologicalIndex};
                bioCube = biologicalQuantities.(biologicalName);
                bioValues = double(bioCube(voxelIndices));
                bioValues = bioValues(isfinite(bioValues));
                if isempty(bioValues)
                    continue;
                end

                bioSorted = sort(bioValues(:));
                bioMin = double(bioSorted(1));
                bioMax = double(bioSorted(end));
                if bioMax == bioMin
                    bioGrid = [bioMin, bioMax + max(abs(bioMax), 1) * 1e-9];
                else
                    bioGrid = linspace(bioMin, bioMax, numel(doseGridPerFraction));
                end
                bioVolume = zeros(size(bioGrid));
                for bioPointIndex = 1:numel(bioGrid)
                    bioVolume(bioPointIndex) = ...
                        100 * sum(bioValues >= bioGrid(bioPointIndex)) / numel(bioValues);
                end

                entry.biologicalDvh.(biologicalName) = struct( ...
                    'doseGrid', double(bioGrid(:)'), ...
                    'volumePoints', double(bioVolume(:)'), ...
                    'unit', bioUnits.(biologicalName), ...
                    'isDoseQuantity', logical(bioIsDose.(biologicalName)), ...
                    'fractionCount', fractionCount);

                bioMetric = struct();
                bioMetric.mean = double(mean(bioValues));
                bioMetric.min = double(min(bioValues));
                bioMetric.max = double(max(bioValues));
                bioMetric.std = double(std(bioValues));
                bioMetric.D_2 = double(bioSorted(max(1, ceil(0.98 * numel(bioSorted)))));
                bioMetric.D_5 = double(bioSorted(max(1, ceil(0.95 * numel(bioSorted)))));
                bioMetric.D_95 = double(bioSorted(max(1, ceil(0.05 * numel(bioSorted)))));
                bioMetric.D_98 = double(bioSorted(max(1, ceil(0.02 * numel(bioSorted)))));
                bioMetric.unit = bioUnits.(biologicalName);
                entry.biologicalMetrics.(biologicalName) = bioMetric;
            end
        end
    end

    % Retain all original quality indicators.
    entry.metrics = struct();

    metricNames = fieldnames(qi(i));

    for j = 1:numel(metricNames)
        fieldName = metricNames{j};

        if strcmp(fieldName, 'name')
            continue;
        end

        entry.metrics.(fieldName) = qi(i).(fieldName);
    end

    % Explicitly labelled dose metrics in Gy.
    entry.metricsPerFractionGy = struct();
    entry.metricsTotalCourseGy = struct();

    for j = 1:numel(doseMetricNames)
        fieldName = doseMetricNames{j};

        if isfield(qi(i), fieldName)
            metricValue = qi(i).(fieldName);

            if isnumeric(metricValue) && isscalar(metricValue) && ...
                    isfinite(metricValue)

                entry.metricsPerFractionGy.(fieldName) = ...
                    double(metricValue);

                entry.metricsTotalCourseGy.(fieldName) = ...
                    double(metricValue) .* fractionCount;
            end
        end
    end

    % Dimensionless indicators are kept separate from Gy metrics.
    entry.qualityIndicators = struct();

    dimensionlessNames = {'CI_1_67Gy', 'HI_1_67Gy'};

    for j = 1:numel(dimensionlessNames)
        fieldName = dimensionlessNames{j};

        if isfield(qi(i), fieldName)
            value = qi(i).(fieldName);

            if isnumeric(value) && isscalar(value) && isfinite(value)
                entry.qualityIndicators.(fieldName) = double(value);
            end
        end
    end

    if isfield(entry.qualityIndicators, 'CI_1_67Gy') || ...
            isfield(entry.qualityIndicators, 'HI_1_67Gy')

        entry.qualityIndicators.referenceDosePerFractionGy = 1.67;
        entry.qualityIndicators.referenceDoseTotalCourseGy = ...
            1.67 .* fractionCount;
    end

    exportData.structures{i} = entry;
end

fprintf('MEDICALMATH_STAGE|export_json|Building JSON results and dose previews.\n');
fflush(stdout);
jsonText = jsonencode(exportData);

fprintf('MEDICALMATH_STAGE|export_write|Writing final JSON result file.\n');
fflush(stdout);
jsonPath = fullfile(outputDir, 'matRad_results.json');
fid = fopen(jsonPath, 'w');

if fid < 0
    error('Could not create JSON output file.');
end

fprintf(fid, '%s', jsonText);
fclose(fid);
fprintf('MEDICALMATH_STAGE|export_complete|MAT and JSON exports completed.\n');
fflush(stdout);

fprintf('\nMedical Math matRad export completed successfully.\n');
fprintf('Fractions: %g\n', fractionCount);
fprintf('Structures: %d\n', numel(dvh));
fprintf('MAT file: %s\n', matPath);
fprintf('JSON file: %s\n', jsonPath);
